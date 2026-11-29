import { ConfigParseError, parseConfigSource, scriptNameFor } from "bindwise/core";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { sendAlerts } from "../alerts.js";
import { API_KEY_PATTERN, encryptSecret, generateApiKey, hashApiKey, randomId } from "../crypto.js";
import {
  countWorkers,
  getWorker,
  getWorkspaceByKeyHash,
  latestRuns,
  listWorkers,
  publicRun,
  publicWorker,
  type RunRow,
  type WorkerRow,
} from "../db.js";
import { alertTargets, checkWorker } from "../drift/job.js";
import { PolicySchema, parsePolicy } from "../drift/policy.js";
import { canAddWorker, PLANS } from "../plans.js";
import type { AppDeps, AppEnv } from "../types.js";
import {
  AlertsSchema,
  CreateWorkerSchema,
  invalid,
  parseJson,
  RunsQuerySchema,
  UpdateConfigSchema,
  UpdateTokenSchema,
} from "../validation.js";

export const MANUAL_CHECK_COOLDOWN_MS = 15_000;

const requireKey: MiddlewareHandler<AppEnv> = async (c, next) => {
  const header = c.req.header("authorization") ?? "";
  const key = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!API_KEY_PATTERN.test(key)) {
    return c.json({ error: "unauthorized", message: "Send your workspace API key as a Bearer token." }, 401);
  }
  const ws = await getWorkspaceByKeyHash(c.env.DB, await hashApiKey(key));
  if (!ws) return c.json({ error: "unauthorized", message: "That API key is not valid." }, 401);
  c.set("workspace", ws);
  await next();
};

/** Reads stay available after a subscription lapses; anything that writes or calls Cloudflare does not. */
const requireActive: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.get("workspace").status !== "active") {
    return c.json(
      { error: "subscription_inactive", message: "Your subscription is not active. Renew it to make changes." },
      402,
    );
  }
  await next();
};

function encryptionKey(c: Context<AppEnv>): string | Response {
  const key = c.env.TOKEN_ENCRYPTION_KEY;
  if (!key) return c.json({ error: "server_misconfigured", message: "Encryption key is not configured." }, 503);
  return key;
}

type ParsedConfig =
  | { ok: true; script: string | undefined; envs: string[] }
  | { ok: false; response: Response };

function validateConfig(
  c: Context<AppEnv>,
  source: string,
  format: "toml" | "json" | "jsonc",
  env: string | null,
): ParsedConfig {
  try {
    const config = parseConfigSource(`wrangler.${format}`, source);
    const envs = config.envs.map((e) => e.name as string);
    const block = env === null ? config.top : config.envs.find((e) => e.name === env);
    if (!block) {
      return {
        ok: false,
        response: c.json(
          {
            error: "unknown_env",
            message: `env.${env} is not defined in this config${envs.length ? ` (found: ${envs.join(", ")})` : ""}`,
          },
          422,
        ),
      };
    }
    return { ok: true, script: scriptNameFor(config, block), envs };
  } catch (err) {
    if (err instanceof ConfigParseError) {
      const at = err.line ? ` (line ${err.line}${err.column ? `, column ${err.column}` : ""})` : "";
      return { ok: false, response: c.json({ error: "invalid_config", message: `${err.message}${at}` }, 422) };
    }
    throw err;
  }
}

function workspaceView(ws: AppEnv["Variables"]["workspace"], workers: number) {
  const plan = PLANS[ws.plan];
  return {
    id: ws.id,
    status: ws.status,
    email: ws.customer_email,
    plan: {
      id: plan.id,
      name: plan.name,
      priceUsd: plan.priceUsd,
      workerLimit: plan.workerLimit,
      intervalSeconds: plan.intervalSeconds,
      customPolicy: plan.customPolicy,
      retentionDays: plan.retentionDays,
    },
    usage: { workers },
    alerts: { slack: ws.slack_webhook_enc !== null, discord: ws.discord_webhook_enc !== null },
    policy: plan.customPolicy ? (parsePolicy(ws.policy_json) ?? PolicySchema.parse({})) : null,
    createdAt: new Date(ws.created_at).toISOString(),
  };
}

export function apiRoutes(deps: AppDeps) {
  const app = new Hono<AppEnv>();
  const now = deps.now ?? Date.now;
  const checkDeps = { fetch: deps.fetch, now };

  app.use("*", requireKey);
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });

  app.get("/workspace", async (c) => {
    const ws = c.get("workspace");
    return c.json(workspaceView(ws, await countWorkers(c.env.DB, ws.id)));
  });

  app.post("/keys/rotate", requireActive, async (c) => {
    const ws = c.get("workspace");
    const apiKey = generateApiKey();
    await c.env.DB.prepare("UPDATE workspaces SET api_key_hash = ?, updated_at = ? WHERE id = ?")
      .bind(await hashApiKey(apiKey), now(), ws.id)
      .run();
    return c.json({ apiKey });
  });

  app.get("/workers", async (c) => {
    const ws = c.get("workspace");
    const [workers, latest] = await Promise.all([listWorkers(c.env.DB, ws.id), latestRuns(c.env.DB, ws.id)]);
    return c.json({ workers: workers.map((w) => publicWorker(w, latest.get(w.id))) });
  });

  app.post("/workers", requireActive, async (c) => {
    const ws = c.get("workspace");
    const parsed = await parseJson(c, CreateWorkerSchema);
    if (!parsed.ok) return parsed.response;
    const input = parsed.data;
    const plan = PLANS[ws.plan];
    if (!canAddWorker(plan, await countWorkers(c.env.DB, ws.id))) {
      return c.json(
        {
          error: "plan_limit",
          message: `The ${plan.name} plan monitors up to ${plan.workerLimit} Workers. Upgrade to Business for unlimited.`,
        },
        403,
      );
    }
    const env = input.env ?? null;
    const cfg = validateConfig(c, input.config, input.configFormat, env);
    if (!cfg.ok) return cfg.response;
    const script = input.script ?? cfg.script;
    if (!script) {
      return c.json({ error: "script_required", message: "The config has no name; pass the deployed script name." }, 422);
    }
    const key = encryptionKey(c);
    if (typeof key !== "string") return key;
    const id = randomId("wkr");
    const t = now();
    const row: WorkerRow = {
      id,
      workspace_id: ws.id,
      name: input.name,
      account_id: input.accountId,
      script,
      env,
      config_source: input.config,
      config_format: input.configFormat,
      config_commit: null,
      config_updated_at: t,
      token_enc: await encryptSecret(key, input.cloudflareToken, `worker:${id}`),
      last_checked_at: null,
      last_status: null,
      last_fingerprint: null,
      created_at: t,
      updated_at: t,
    };
    await c.env.DB.prepare(
      `INSERT INTO monitored_workers (id, workspace_id, name, account_id, script, env, config_source,
         config_format, config_commit, config_updated_at, token_enc, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        row.id,
        row.workspace_id,
        row.name,
        row.account_id,
        row.script,
        row.env,
        row.config_source,
        row.config_format,
        row.config_commit,
        row.config_updated_at,
        row.token_enc,
        row.created_at,
        row.updated_at,
      )
      .run();
    let run: RunRow | undefined;
    if (input.checkNow) run = await checkWorker(c.env, row, ws, "manual", checkDeps);
    const fresh = (await getWorker(c.env.DB, ws.id, id)) ?? row;
    return c.json({ worker: publicWorker(fresh, run) }, 201);
  });

  app.delete("/workers/:id", async (c) => {
    const ws = c.get("workspace");
    const id = c.req.param("id");
    const res = await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM runs WHERE worker_id = ? AND workspace_id = ?").bind(id, ws.id),
      c.env.DB.prepare("DELETE FROM monitored_workers WHERE id = ? AND workspace_id = ?").bind(id, ws.id),
    ]);
    if ((res[1]?.meta.changes ?? 0) === 0) return c.json({ error: "not_found", message: "No such Worker." }, 404);
    return c.body(null, 204);
  });

  app.post("/workers/:id/check", requireActive, async (c) => {
    const ws = c.get("workspace");
    const worker = await getWorker(c.env.DB, ws.id, c.req.param("id"));
    if (!worker) return c.json({ error: "not_found", message: "No such Worker." }, 404);
    if (worker.last_checked_at !== null && now() - worker.last_checked_at < MANUAL_CHECK_COOLDOWN_MS) {
      c.header("Retry-After", "15");
      return c.json({ error: "too_soon", message: "This Worker was checked a moment ago." }, 429);
    }
    const run = await checkWorker(c.env, worker, ws, "manual", checkDeps);
    return c.json({ run: publicRun(run) });
  });

  app.get("/workers/:id/runs", async (c) => {
    const ws = c.get("workspace");
    const worker = await getWorker(c.env.DB, ws.id, c.req.param("id"));
    if (!worker) return c.json({ error: "not_found", message: "No such Worker." }, 404);
    const q = RunsQuerySchema.safeParse(c.req.query());
    if (!q.success) return invalid(c, q.error);
    const { limit, cursor } = q.data;
    let sql = "SELECT * FROM runs WHERE worker_id = ?";
    const params: unknown[] = [worker.id];
    if (cursor) {
      const [at, id] = cursor.split(":");
      sql += " AND (started_at < ? OR (started_at = ? AND id < ?))";
      params.push(Number(at), Number(at), id);
    }
    sql += " ORDER BY started_at DESC, id DESC LIMIT ?";
    params.push(limit + 1);
    const { results } = await c.env.DB.prepare(sql)
      .bind(...params)
      .all<RunRow>();
    const page = results.slice(0, limit);
    const last = page[page.length - 1];
    return c.json({
      runs: page.map(publicRun),
      nextCursor: results.length > limit && last ? `${last.started_at}:${last.id}` : null,
    });
  });

  app.put("/workers/:id/config", requireActive, async (c) => {
    const ws = c.get("workspace");
    const worker = await getWorker(c.env.DB, ws.id, c.req.param("id"));
    if (!worker) return c.json({ error: "not_found", message: "No such Worker." }, 404);
    const parsed = await parseJson(c, UpdateConfigSchema);
    if (!parsed.ok) return parsed.response;
    const input = parsed.data;
    const format = input.configFormat ?? worker.config_format;
    const env = input.env === undefined ? worker.env : input.env;
    const cfg = validateConfig(c, input.config, format, env);
    if (!cfg.ok) return cfg.response;
    const t = now();
    await c.env.DB.prepare(
      `UPDATE monitored_workers SET config_source = ?, config_format = ?, env = ?, config_commit = ?,
         config_updated_at = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(input.config, format, env, input.commit ?? null, t, t, worker.id)
      .run();
    const updated: WorkerRow = {
      ...worker,
      config_source: input.config,
      config_format: format,
      env,
      config_commit: input.commit ?? null,
      config_updated_at: t,
    };
    const run = input.check ? await checkWorker(c.env, updated, ws, "config", checkDeps) : undefined;
    return c.json({ worker: publicWorker((await getWorker(c.env.DB, ws.id, worker.id)) ?? updated, run) });
  });

  app.put("/workers/:id/token", requireActive, async (c) => {
    const ws = c.get("workspace");
    const worker = await getWorker(c.env.DB, ws.id, c.req.param("id"));
    if (!worker) return c.json({ error: "not_found", message: "No such Worker." }, 404);
    const parsed = await parseJson(c, UpdateTokenSchema);
    if (!parsed.ok) return parsed.response;
    const key = encryptionKey(c);
    if (typeof key !== "string") return key;
    await c.env.DB.prepare("UPDATE monitored_workers SET token_enc = ?, updated_at = ? WHERE id = ?")
      .bind(await encryptSecret(key, parsed.data.cloudflareToken, `worker:${worker.id}`), now(), worker.id)
      .run();
    return c.json({ ok: true });
  });

  app.get("/alerts", (c) => {
    const ws = c.get("workspace");
    return c.json({ slack: ws.slack_webhook_enc !== null, discord: ws.discord_webhook_enc !== null });
  });

  app.put("/alerts", requireActive, async (c) => {
    const ws = c.get("workspace");
    const parsed = await parseJson(c, AlertsSchema);
    if (!parsed.ok) return parsed.response;
    const key = encryptionKey(c);
    if (typeof key !== "string") return key;
    const seal = async (value: string | null | undefined, kind: string, current: string | null) => {
      if (value === undefined) return current; // field omitted: keep
      if (value === null || value === "") return null; // cleared
      return encryptSecret(key, value, `workspace:${ws.id}:${kind}`);
    };
    const slack = await seal(parsed.data.slackWebhookUrl, "slack", ws.slack_webhook_enc);
    const discord = await seal(parsed.data.discordWebhookUrl, "discord", ws.discord_webhook_enc);
    await c.env.DB.prepare(
      "UPDATE workspaces SET slack_webhook_enc = ?, discord_webhook_enc = ?, updated_at = ? WHERE id = ?",
    )
      .bind(slack, discord, now(), ws.id)
      .run();
    return c.json({ slack: slack !== null, discord: discord !== null });
  });

  app.post("/alerts/test", requireActive, async (c) => {
    const ws = c.get("workspace");
    const targets = await alertTargets(c.env, ws);
    if (!targets.slack && !targets.discord) {
      return c.json({ error: "no_targets", message: "Add a Slack or Discord webhook first." }, 400);
    }
    const delivered = await sendAlerts(
      targets,
      {
        workerName: "Test alert",
        script: "bindwise-cloud",
        env: null,
        status: "ok",
        previousStatus: "drift",
        items: [],
        message: null,
        dashboardUrl: `${c.env.APP_URL.replace(/\/+$/, "")}/dashboard`,
      },
      deps.fetch,
    );
    return c.json({ delivered }, delivered ? 200 : 502);
  });

  app.put("/policy", requireActive, async (c) => {
    const ws = c.get("workspace");
    if (!PLANS[ws.plan].customPolicy) {
      return c.json({ error: "plan_required", message: "Custom drift policy is part of the Business plan." }, 403);
    }
    const parsed = await parseJson(c, PolicySchema);
    if (!parsed.ok) return parsed.response;
    await c.env.DB.prepare("UPDATE workspaces SET policy_json = ?, updated_at = ? WHERE id = ?")
      .bind(JSON.stringify(parsed.data), now(), ws.id)
      .run();
    return c.json({ policy: parsed.data });
  });

  return app;
}
