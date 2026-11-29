/**
 * Dodo Payments adapter. Everything that depends on Dodo's request and payload shapes lives in
 * this file, behind the BillingProvider interface, so a field rename is a one-file fix.
 *
 * Checkout sessions: POST {base}/checkouts
 *   https://docs.dodopayments.com/api-reference/checkout-sessions/create
 *   https://docs.dodopayments.com/developer-resources/checkout-session
 * Subscription webhooks (payload is the Subscription object under `data`):
 *   https://docs.dodopayments.com/developer-resources/webhooks/intents/subscription
 * Test mode host is test.dodopayments.com, live mode is live.dodopayments.com:
 *   https://docs.dodopayments.com/miscellaneous/test-mode-vs-live-mode
 */

export interface CheckoutInput {
  productId: string;
  email: string;
  returnUrl: string;
  cancelUrl?: string;
  metadata: Record<string, string>;
}

export interface CheckoutSession {
  sessionId: string;
  url: string;
}

export interface BillingProvider {
  createCheckout(input: CheckoutInput): Promise<CheckoutSession>;
}

export class BillingError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "BillingError";
  }
}

export interface DodoOptions {
  apiKey: string;
  baseUrl: string;
  fetch?: typeof fetch;
}

/** The JSON body sent to POST /checkouts. Exported for tests. */
export function checkoutRequestBody(input: CheckoutInput): Record<string, unknown> {
  return {
    product_cart: [{ product_id: input.productId, quantity: 1 }],
    customer: { email: input.email },
    return_url: input.returnUrl,
    ...(input.cancelUrl ? { cancel_url: input.cancelUrl } : {}),
    metadata: input.metadata,
  };
}

export function createDodoProvider(opts: DodoOptions): BillingProvider {
  const f = opts.fetch ?? fetch;
  const base = opts.baseUrl.replace(/\/+$/, "");
  return {
    async createCheckout(input) {
      const res = await f(`${base}/checkouts`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${opts.apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(checkoutRequestBody(input)),
        signal: AbortSignal.timeout(10_000),
      });
      let body: { session_id?: unknown; checkout_url?: unknown; message?: unknown } = {};
      try {
        body = (await res.json()) as typeof body;
      } catch {
        // handled below
      }
      if (!res.ok) {
        const detail = typeof body.message === "string" ? `: ${body.message}` : "";
        throw new BillingError(res.status, `Dodo Payments returned ${res.status}${detail}`);
      }
      if (typeof body.session_id !== "string" || typeof body.checkout_url !== "string") {
        throw new BillingError(502, "Dodo Payments response had no checkout_url");
      }
      return { sessionId: body.session_id, url: body.checkout_url };
    },
  };
}

export type SubscriptionState = "active" | "inactive" | "ignored";

export interface SubscriptionEvent {
  type: string;
  state: SubscriptionState;
  /** Raw Dodo status, e.g. "active", "cancelled", "on_hold". */
  status: string;
  subscriptionId: string;
  productId: string | null;
  customerId: string | null;
  email: string | null;
  checkoutRef: string | null;
  occurredAt: number;
}

const ACTIVE_EVENTS = new Set([
  "subscription.active",
  "subscription.renewed",
  "subscription.plan_changed",
  "subscription.unpaused",
]);
const INACTIVE_EVENTS = new Set([
  "subscription.cancelled",
  "subscription.failed",
  "subscription.expired",
  "subscription.on_hold",
  "subscription.paused",
]);

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

/** Map a webhook body to the fields we use. Returns null for non-subscription events. */
export function parseSubscriptionEvent(payload: unknown): SubscriptionEvent | null {
  if (typeof payload !== "object" || payload === null) return null;
  const p = payload as Record<string, unknown>;
  const type = str(p.type);
  if (!type?.startsWith("subscription.")) return null;
  const data = (p.data ?? {}) as Record<string, unknown>;
  const subscriptionId = str(data.subscription_id);
  if (!subscriptionId) return null;
  const customer = (data.customer ?? {}) as Record<string, unknown>;
  const metadata = (data.metadata ?? {}) as Record<string, unknown>;
  const occurred = Date.parse(str(p.timestamp) ?? "");
  return {
    type,
    state: ACTIVE_EVENTS.has(type) ? "active" : INACTIVE_EVENTS.has(type) ? "inactive" : "ignored",
    status: str(data.status) ?? type.slice("subscription.".length),
    subscriptionId,
    productId: str(data.product_id),
    customerId: str(customer.customer_id),
    email: str(customer.email),
    checkoutRef: str(metadata.checkout_ref),
    occurredAt: Number.isFinite(occurred) ? occurred : Date.now(),
  };
}
