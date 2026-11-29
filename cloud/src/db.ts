import type { DriftItem } from "bindwise/core";
import type { PlanId } from "./plans.js";

export type WorkspaceStatus = "active" | "inactive";
export type RunStatus = "ok" | "drift" | "error";
export type RunTrigger = "schedule" | "manual" | "config";

export interface WorkspaceRow {
  id: string;
  checkout_ref: string | null;
  plan: PlanId;
  status: WorkspaceStatus;
  customer_email: string | null;
  dodo_subscription_id: string | null;
  dodo_customer_id: string | null;
  api_key_hash: string | null;
  key_revealed_at: number | null;
  slack_webhook_enc: string | null;
  discord_webhook_enc: string | null;
  policy_json: string | null;
  last_event_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface WorkerRow {
  id: string;
  workspace_id: string;
  name: string;
  account_id: string;
  script: string;
  env: string | null;
  config_source: string;
  config_format: "toml" | "json" | "jsonc";
  config_commit: string | null;
  config_updated_at: number;
  token_enc: string;
  last_checked_at: number | null;
  last_status: RunStatus | null;
  last_fingerprint: string | null;
  created_at: number;
  updated_at: number;
}

export interface RunRow {
  id: string;
  worker_id: string;
  workspace_id: string;
  trigger: RunTrigger;
  status: RunStatus;
  error_count: number;
  warning_count: number;
  info_count: number;
  items_json: string;
  fingerprint: string;
  message: string | null;
  alerted: number;
  duration_ms: number;
  started_at: number;
}

export function getWorkspaceByKeyHash(db: D1Database, hash: string) {
  return db.prepare("SELECT * FROM workspaces WHERE api_key_hash = ?").bind(hash).first<WorkspaceRow>();
}

export function getWorkspace(db: D1Database, id: string) {
  return db.prepare("SELECT * FROM workspaces WHERE id = ?").bind(id).first<WorkspaceRow>();
}

export async function countWorkers(db: D1Database, workspaceId: string): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM monitored_workers WHERE workspace_id = ?")
    .bind(workspaceId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export function getWorker(db: D1Database, workspaceId: string, id: string) {
  return db
    .prepare("SELECT * FROM monitored_workers WHERE id = ? AND workspace_id = ?")
    .bind(id, workspaceId)
    .first<WorkerRow>();
}

export async function listWorkers(db: D1Database, workspaceId: string): Promise<WorkerRow[]> {
  const { results } = await db
    .prepare("SELECT * FROM monitored_workers WHERE workspace_id = ? ORDER BY created_at ASC")
    .bind(workspaceId)
    .all<WorkerRow>();
  return results;
}

export async function latestRuns(db: D1Database, workspaceId: string): Promise<Map<string, RunRow>> {
  const { results } = await db
    .prepare(
      `SELECT r.* FROM runs r
       JOIN monitored_workers w ON w.id = r.worker_id AND w.last_checked_at = r.started_at
       WHERE r.workspace_id = ?`,
    )
    .bind(workspaceId)
    .all<RunRow>();
  const map = new Map<string, RunRow>();
  for (const r of results) map.set(r.worker_id, r);
  return map;
}

export function insertRun(db: D1Database, run: RunRow): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO runs (id, worker_id, workspace_id, trigger, status, error_count, warning_count,
         info_count, items_json, fingerprint, message, alerted, duration_ms, started_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      run.id,
      run.worker_id,
      run.workspace_id,
      run.trigger,
      run.status,
      run.error_count,
      run.warning_count,
      run.info_count,
      run.items_json,
      run.fingerprint,
      run.message,
      run.alerted,
      run.duration_ms,
      run.started_at,
    );
}

export function publicRun(run: RunRow) {
  return {
    id: run.id,
    trigger: run.trigger,
    status: run.status,
    counts: { error: run.error_count, warning: run.warning_count, info: run.info_count },
    items: JSON.parse(run.items_json) as DriftItem[],
    message: run.message,
    alerted: run.alerted === 1,
    durationMs: run.duration_ms,
    startedAt: new Date(run.started_at).toISOString(),
  };
}

export function publicWorker(w: WorkerRow, last?: RunRow) {
  return {
    id: w.id,
    name: w.name,
    accountId: w.account_id,
    script: w.script,
    env: w.env,
    configFormat: w.config_format,
    configCommit: w.config_commit,
    configUpdatedAt: new Date(w.config_updated_at).toISOString(),
    lastCheckedAt: w.last_checked_at ? new Date(w.last_checked_at).toISOString() : null,
    status: w.last_status ?? "pending",
    lastRun: last ? publicRun(last) : null,
    createdAt: new Date(w.created_at).toISOString(),
  };
}
