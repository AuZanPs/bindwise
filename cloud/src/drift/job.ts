import {
  CloudflareApiError,
  type DriftItem,
  diffDeployment,
  fetchDeployedSettings,
  parseConfigSource,
} from "bindwise/core";
import { type AlertTargets, sendAlerts } from "../alerts.js";
import { decryptSecret, randomId, sha256Hex } from "../crypto.js";
import {
  insertRun,
  type RunRow,
  type RunStatus,
  type RunTrigger,
  type WorkerRow,
  type WorkspaceRow,
} from "../db.js";
import type { Env } from "../env.js";
import { PLANS, SCHEDULE_SLACK_SECONDS } from "../plans.js";
import { applyPolicy, parsePolicy } from "./policy.js";

export interface CheckDeps {
  fetch?: typeof fetch;
  now?: () => number;
  /** Timeout for the Cloudflare API call. */
  timeoutMs?: number;
}

export class CheckError extends Error {}

/** Stable fingerprint of a drift result: same problems, same hash, regardless of order. */
export async function driftFingerprint(status: RunStatus, items: DriftItem[], message?: string | null) {
  if (status === "error") return sha256Hex(`error|${message ?? ""}`);
  const parts = items
    .filter((i) => i.severity !== "info")
    .map((i) => `${i.kind}|${i.binding ?? ""}|${i.severity}|${i.message}`)
    .sort();
  return sha256Hex(`${status}|${parts.join("\n")}`);
}

/**
 * Alert only when the result changes. A first run that is clean stays quiet; a first run with
 * drift or an error alerts; recovering to clean sends one "resolved" message.
 */
export function shouldAlert(
  previous: { status: RunStatus | null; fingerprint: string | null },
  next: { status: RunStatus; fingerprint: string },
): boolean {
  if (previous.fingerprint === next.fingerprint) return false;
  if (previous.status === null && next.status === "ok") return false;
  return true;
}

function safeMessage(err: unknown, token: string | null): string {
  let msg: string;
  if (err instanceof CloudflareApiError || err instanceof CheckError) msg = err.message;
  else if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
    msg = "Cloudflare API did not answer in time";
  } else if (err instanceof Error) msg = `Check failed: ${err.message}`;
  else msg = "Check failed";
  if (token) msg = msg.split(token).join("[redacted]");
  return msg.slice(0, 500);
}

export async function alertTargets(env: Env, ws: WorkspaceRow): Promise<AlertTargets> {
  const key = env.TOKEN_ENCRYPTION_KEY;
  if (!key) return {};
  const open = async (value: string | null, kind: string) => {
    if (!value) return null;
    try {
      return await decryptSecret(key, value, `workspace:${ws.id}:${kind}`);
    } catch {
      return null;
    }
  };
  return { slack: await open(ws.slack_webhook_enc, "slack"), discord: await open(ws.discord_webhook_enc, "discord") };
}

export async function checkWorker(
  env: Env,
  worker: WorkerRow,
  workspace: WorkspaceRow,
  trigger: RunTrigger,
  deps: CheckDeps = {},
): Promise<RunRow> {
  const now = deps.now ?? Date.now;
  const f = deps.fetch ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 15_000;
  const started = now();
  let status: RunStatus = "ok";
  let items: DriftItem[] = [];
  let message: string | null = null;
  let token: string | null = null;

  try {
    if (!env.TOKEN_ENCRYPTION_KEY) throw new CheckError("Server is missing TOKEN_ENCRYPTION_KEY");
    const config = parseConfigSource(`wrangler.${worker.config_format}`, worker.config_source);
    const block = worker.env === null ? config.top : config.envs.find((e) => e.name === worker.env);
    if (!block) throw new CheckError(`env.${worker.env} is not defined in the stored config`);
    try {
      token = await decryptSecret(env.TOKEN_ENCRYPTION_KEY, worker.token_enc, `worker:${worker.id}`);
    } catch {
      throw new CheckError("The stored Cloudflare token could not be decrypted; save the token again");
    }
    const settings = await fetchDeployedSettings({
      accountId: worker.account_id,
      apiToken: token,
      script: worker.script,
      fetch: ((input: RequestInfo | URL, init?: RequestInit) =>
        f(input, { ...init, signal: AbortSignal.timeout(timeoutMs) })) as typeof fetch,
    });
    const report = diffDeployment(config, block, settings);
    items = applyPolicy(report.items, workspace.plan === "business" ? parsePolicy(workspace.policy_json) : null);
    status = items.some((i) => i.severity !== "info") ? "drift" : "ok";
  } catch (err) {
    status = "error";
    items = [];
    message = safeMessage(err, token);
  }

  const fingerprint = await driftFingerprint(status, items, message);
  const run: RunRow = {
    id: randomId("run"),
    worker_id: worker.id,
    workspace_id: workspace.id,
    trigger,
    status,
    error_count: items.filter((i) => i.severity === "error").length,
    warning_count: items.filter((i) => i.severity === "warning").length,
    info_count: items.filter((i) => i.severity === "info").length,
    items_json: JSON.stringify(items),
    fingerprint,
    message,
    alerted: 0,
    duration_ms: 0,
    started_at: started,
  };

  if (shouldAlert({ status: worker.last_status, fingerprint: worker.last_fingerprint }, { status, fingerprint })) {
    const targets = await alertTargets(env, workspace);
    if (targets.slack || targets.discord) {
      const delivered = await sendAlerts(
        targets,
        {
          workerName: worker.name,
          script: worker.script,
          env: worker.env,
          status,
          previousStatus: worker.last_status,
          items,
          message,
          dashboardUrl: `${env.APP_URL.replace(/\/+$/, "")}/dashboard#worker=${worker.id}`,
        },
        f,
      );
      run.alerted = delivered ? 1 : 0;
    }
  }

  run.duration_ms = Math.max(0, now() - started);
  await env.DB.batch([
    insertRun(env.DB, run),
    env.DB.prepare(
      `UPDATE monitored_workers SET last_checked_at = ?, last_status = ?, last_fingerprint = ?, updated_at = ?
       WHERE id = ?`,
    ).bind(started, status, fingerprint, now(), worker.id),
  ]);
  return run;
}

/** Run tasks with at most `limit` in flight. */
export async function pool<T>(items: T[], limit: number, task: (item: T) => Promise<void>) {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++] as T;
      await task(item);
    }
  });
  await Promise.all(runners);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export interface ScheduleSummary {
  checked: number;
  ok: number;
  drift: number;
  error: number;
  alerts: number;
  failures: number;
}

export const SCHEDULE_BATCH = 200;
export const SCHEDULE_CONCURRENCY = 5;

export async function runScheduledChecks(env: Env, deps: CheckDeps = {}): Promise<ScheduleSummary> {
  const now = (deps.now ?? Date.now)();
  const cutoff = (plan: keyof typeof PLANS) => now - (PLANS[plan].intervalSeconds - SCHEDULE_SLACK_SECONDS) * 1000;
  const { results: due } = await env.DB.prepare(
    `SELECT w.* FROM monitored_workers w
     JOIN workspaces s ON s.id = w.workspace_id
     WHERE s.status = 'active'
       AND (w.last_checked_at IS NULL
            OR (s.plan = 'team' AND w.last_checked_at <= ?)
            OR (s.plan = 'business' AND w.last_checked_at <= ?))
     ORDER BY COALESCE(w.last_checked_at, 0) ASC
     LIMIT ?`,
  )
    .bind(cutoff("team"), cutoff("business"), SCHEDULE_BATCH)
    .all<WorkerRow>();

  const summary: ScheduleSummary = { checked: 0, ok: 0, drift: 0, error: 0, alerts: 0, failures: 0 };
  const workspaces = new Map<string, WorkspaceRow | null>();
  for (const id of new Set(due.map((w) => w.workspace_id))) {
    workspaces.set(id, await env.DB.prepare("SELECT * FROM workspaces WHERE id = ?").bind(id).first<WorkspaceRow>());
  }

  await pool(due, SCHEDULE_CONCURRENCY, async (worker) => {
    const ws = workspaces.get(worker.workspace_id);
    if (!ws) return;
    try {
      const run = await withTimeout(checkWorker(env, worker, ws, "schedule", deps), 30_000);
      summary.checked++;
      summary[run.status]++;
      summary.alerts += run.alerted;
    } catch (err) {
      summary.failures++;
      console.error(JSON.stringify({ event: "check_failed", worker: worker.id, error: String((err as Error)?.message ?? err).slice(0, 200) }));
    }
  });

  // Housekeeping: rate-limit windows and run history past each plan's retention.
  const day = 86_400_000;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM rate_limits WHERE window_start < ?").bind(now - 3_600_000),
    env.DB.prepare("DELETE FROM runs WHERE started_at < ?").bind(now - PLANS.business.retentionDays * day),
    env.DB.prepare(
      "DELETE FROM runs WHERE started_at < ? AND workspace_id IN (SELECT id FROM workspaces WHERE plan = 'team')",
    ).bind(now - PLANS.team.retentionDays * day),
  ]);
  return summary;
}
