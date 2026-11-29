import { fromBase64, timingSafeEqual } from "./crypto.js";

/**
 * Standard Webhooks verification (https://www.standardwebhooks.com/), the scheme Dodo Payments
 * uses: https://docs.dodopayments.com/developer-resources/webhooks#verifying-signatures
 */
export const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

export interface WebhookHeaders {
  id: string | null | undefined;
  timestamp: string | null | undefined;
  signature: string | null | undefined;
}

export type VerifyResult =
  | { ok: true; id: string; timestamp: number }
  | {
      ok: false;
      reason: "missing-headers" | "bad-timestamp" | "expired" | "bad-signature" | "bad-secret";
    };

const encoder = new TextEncoder();

function signingKey(secret: string): Uint8Array | null {
  const raw = secret.startsWith("whsec_") ? secret.slice("whsec_".length) : secret;
  try {
    const key = fromBase64(raw);
    return key.length ? key : null;
  } catch {
    return null;
  }
}

export async function signWebhook(
  secret: string,
  id: string,
  timestamp: number,
  body: string,
): Promise<string> {
  const key = signingKey(secret);
  if (!key) throw new Error("Invalid webhook secret");
  const hmac = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = await crypto.subtle.sign("HMAC", hmac, encoder.encode(`${id}.${timestamp}.${body}`));
  let bin = "";
  for (const b of new Uint8Array(sig)) bin += String.fromCharCode(b);
  return btoa(bin);
}

export async function verifyWebhook(
  secret: string,
  headers: WebhookHeaders,
  body: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<VerifyResult> {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature) return { ok: false, reason: "missing-headers" };
  if (!/^\d{1,12}$/.test(timestamp)) return { ok: false, reason: "bad-timestamp" };
  const ts = Number(timestamp);
  if (Math.abs(nowSeconds - ts) > WEBHOOK_TOLERANCE_SECONDS)
    return { ok: false, reason: "expired" };
  if (!signingKey(secret)) return { ok: false, reason: "bad-secret" };

  const expected = fromBase64(await signWebhook(secret, id, ts, body));
  for (const part of signature.split(" ")) {
    const [version, value] = part.split(",", 2);
    if (version !== "v1" || !value) continue;
    let candidate: Uint8Array;
    try {
      candidate = fromBase64(value);
    } catch {
      continue;
    }
    if (timingSafeEqual(candidate, expected)) return { ok: true, id, timestamp: ts };
  }
  return { ok: false, reason: "bad-signature" };
}
