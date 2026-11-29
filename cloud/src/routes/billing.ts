import { Hono } from "hono";
import {
  BillingError,
  createDodoProvider,
  parseSubscriptionEvent,
  type SubscriptionEvent,
} from "../billing/dodo.js";
import { generateApiKey, hashApiKey, randomBase62, randomId } from "../crypto.js";
import type { WorkspaceRow } from "../db.js";
import { DEFAULT_DODO_API_BASE, type Env } from "../env.js";
import { isPlanId, type PlanId, PLANS } from "../plans.js";
import { clientIp, rateLimit } from "../ratelimit.js";
import type { AppDeps, AppEnv } from "../types.js";
import { CheckoutSchema, parseJson, RevealSchema } from "../validation.js";
import { verifyWebhook } from "../webhooks.js";

function configured(value: string | undefined): value is string {
  return typeof value === "string" && value.length > 0 && !value.startsWith("REPLACE_");
}

function productFor(env: Env, plan: PlanId): string | undefined {
  return plan === "team" ? env.DODO_PRODUCT_TEAM : env.DODO_PRODUCT_BUSINESS;
}

function planForProduct(env: Env, productId: string | null): PlanId | null {
  if (!productId) return null;
  if (productId === env.DODO_PRODUCT_TEAM) return "team";
  if (productId === env.DODO_PRODUCT_BUSINESS) return "business";
  return null;
}

/** Statements that apply one subscription event. Empty when the event is stale or irrelevant. */
export async function subscriptionStatements(
  env: Env,
  ev: SubscriptionEvent,
  now: number,
): Promise<D1PreparedStatement[]> {
  const db = env.DB;
  if (ev.state === "ignored") return [];
  let ws = await db
    .prepare("SELECT * FROM workspaces WHERE dodo_subscription_id = ?")
    .bind(ev.subscriptionId)
    .first<WorkspaceRow>();
  const checkout = ev.checkoutRef
    ? await db
        .prepare("SELECT plan, email FROM checkouts WHERE ref = ?")
        .bind(ev.checkoutRef)
        .first<{ plan: string; email: string }>()
    : null;
  if (!ws && checkout && ev.checkoutRef) {
    ws = await db.prepare("SELECT * FROM workspaces WHERE checkout_ref = ?").bind(ev.checkoutRef).first<WorkspaceRow>();
  }
  const productPlan = planForProduct(env, ev.productId);
  const status = ev.state === "active" ? "active" : "inactive";

  if (ws) {
    // Events can arrive out of order; never let an older event overwrite a newer state.
    if (ws.last_event_at !== null && ev.occurredAt < ws.last_event_at) return [];
    return [
      db
        .prepare(
          `UPDATE workspaces SET status = ?, plan = ?, customer_email = COALESCE(?, customer_email),
             dodo_subscription_id = ?, dodo_customer_id = COALESCE(?, dodo_customer_id),
             last_event_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .bind(status, productPlan ?? ws.plan, ev.email, ev.subscriptionId, ev.customerId, ev.occurredAt, now, ws.id),
    ];
  }
  if (ev.state !== "active") return [];
  const plan: PlanId = productPlan ?? (checkout && isPlanId(checkout.plan) ? checkout.plan : "team");
  return [
    db
      .prepare(
        `INSERT INTO workspaces (id, checkout_ref, plan, status, customer_email, dodo_subscription_id,
           dodo_customer_id, last_event_at, created_at, updated_at)
         VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        randomId("ws"),
        checkout ? ev.checkoutRef : null,
        plan,
        ev.email ?? checkout?.email ?? null,
        ev.subscriptionId,
        ev.customerId,
        ev.occurredAt,
        now,
        now,
      ),
  ];
}

export function billingRoutes(deps: AppDeps) {
  const app = new Hono<AppEnv>();
  const now = deps.now ?? Date.now;

  app.get("/plans", (c) =>
    c.json({
      plans: Object.values(PLANS).map((p) => ({
        id: p.id,
        name: p.name,
        priceUsd: p.priceUsd,
        workerLimit: p.workerLimit,
        intervalSeconds: p.intervalSeconds,
        customPolicy: p.customPolicy,
        retentionDays: p.retentionDays,
      })),
      testMode: (c.env.DODO_API_BASE ?? DEFAULT_DODO_API_BASE).includes("test."),
    }),
  );

  app.post("/checkout", async (c) => {
    const limit = await rateLimit(c.env.DB, `checkout:${clientIp(c.req.raw.headers)}`, 10, 60, now());
    if (!limit.allowed) {
      c.header("Retry-After", String(limit.retryAfter));
      return c.json({ error: "rate_limited", message: "Too many checkout attempts. Try again in a minute." }, 429);
    }
    const parsed = await parseJson(c, CheckoutSchema);
    if (!parsed.ok) return parsed.response;
    const { plan, email } = parsed.data;
    const productId = productFor(c.env, plan);
    if (!configured(c.env.DODO_API_KEY) || !configured(productId)) {
      return c.json({ error: "billing_unavailable", message: "Checkout is not configured yet." }, 503);
    }
    const ref = randomBase62(24);
    await c.env.DB.prepare("INSERT INTO checkouts (ref, plan, email, created_at) VALUES (?, ?, ?, ?)")
      .bind(ref, plan, email.toLowerCase(), now())
      .run();
    const base = c.env.DODO_API_BASE || DEFAULT_DODO_API_BASE;
    const appUrl = c.env.APP_URL.replace(/\/+$/, "");
    const provider = createDodoProvider({ apiKey: c.env.DODO_API_KEY, baseUrl: base, fetch: deps.fetch });
    try {
      const session = await provider.createCheckout({
        productId,
        email,
        returnUrl: `${appUrl}/welcome?ws=${ref}`,
        cancelUrl: `${appUrl}/#pricing`,
        metadata: { checkout_ref: ref, plan },
      });
      await c.env.DB.prepare("UPDATE checkouts SET session_id = ? WHERE ref = ?").bind(session.sessionId, ref).run();
      return c.json({ checkoutUrl: session.url, ref, testMode: base.includes("test.") });
    } catch (err) {
      const status = err instanceof BillingError ? err.status : 0;
      console.error(JSON.stringify({ event: "checkout_failed", status }));
      return c.json({ error: "checkout_failed", message: "Could not start checkout. Please try again." }, 502);
    }
  });

  app.post("/webhooks/dodo", async (c) => {
    const secret = c.env.DODO_WEBHOOK_SECRET;
    if (!configured(secret)) return c.json({ error: "webhooks_unavailable" }, 503);
    const body = await c.req.text();
    if (body.length > 1_000_000) return c.json({ error: "payload_too_large" }, 413);
    const verified = await verifyWebhook(
      secret,
      {
        id: c.req.header("webhook-id"),
        timestamp: c.req.header("webhook-timestamp"),
        signature: c.req.header("webhook-signature"),
      },
      body,
      Math.floor(now() / 1000),
    );
    if (!verified.ok) return c.json({ error: "invalid_signature", reason: verified.reason }, 401);

    const seen = await c.env.DB.prepare("SELECT 1 AS hit FROM webhook_events WHERE id = ?").bind(verified.id).first();
    if (seen) return c.json({ received: true, duplicate: true });

    let payload: unknown;
    try {
      payload = JSON.parse(body);
    } catch {
      return c.json({ error: "invalid_json" }, 400);
    }
    const type = typeof (payload as { type?: unknown })?.type === "string" ? (payload as { type: string }).type : "unknown";
    const ev = parseSubscriptionEvent(payload);
    const statements = ev ? await subscriptionStatements(c.env, ev, now()) : [];
    statements.push(
      c.env.DB.prepare("INSERT OR IGNORE INTO webhook_events (id, type, received_at) VALUES (?, ?, ?)").bind(
        verified.id,
        type.slice(0, 64),
        now(),
      ),
    );
    await c.env.DB.batch(statements);
    console.log(JSON.stringify({ event: "webhook", type, applied: statements.length > 1 }));
    return c.json({ received: true });
  });

  app.post("/keys/reveal", async (c) => {
    c.header("Cache-Control", "no-store");
    const limit = await rateLimit(c.env.DB, `reveal:${clientIp(c.req.raw.headers)}`, 20, 60, now());
    if (!limit.allowed) {
      c.header("Retry-After", String(limit.retryAfter));
      return c.json({ error: "rate_limited", message: "Too many attempts. Try again in a minute." }, 429);
    }
    const parsed = await parseJson(c, RevealSchema);
    if (!parsed.ok) return parsed.response;
    const { ref } = parsed.data;
    const ws = await c.env.DB.prepare("SELECT * FROM workspaces WHERE checkout_ref = ?").bind(ref).first<WorkspaceRow>();
    if (!ws) {
      const pending = await c.env.DB.prepare("SELECT 1 AS hit FROM checkouts WHERE ref = ?").bind(ref).first();
      if (pending) return c.json({ status: "pending", message: "Waiting for payment confirmation." }, 202);
      return c.json({ error: "not_found", message: "We could not find that checkout." }, 404);
    }
    if (ws.key_revealed_at !== null) {
      return c.json(
        {
          error: "already_revealed",
          message: "This key was already shown once. Rotate it from the dashboard if you lost it.",
        },
        410,
      );
    }
    if (ws.status !== "active") {
      return c.json({ error: "subscription_inactive", message: "This subscription is not active." }, 402);
    }
    const apiKey = generateApiKey();
    const result = await c.env.DB.prepare(
      `UPDATE workspaces SET api_key_hash = ?, key_revealed_at = ?, updated_at = ?
       WHERE id = ? AND key_revealed_at IS NULL`,
    )
      .bind(await hashApiKey(apiKey), now(), now(), ws.id)
      .run();
    if (result.meta.changes !== 1) {
      return c.json({ error: "already_revealed", message: "This key was already shown once." }, 410);
    }
    return c.json({ status: "ready", apiKey, workspace: { id: ws.id, plan: ws.plan, email: ws.customer_email } });
  });

  return app;
}
