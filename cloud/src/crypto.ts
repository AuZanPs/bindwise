const encoder = new TextEncoder();
const decoder = new TextDecoder();

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

export const API_KEY_PREFIX = "bw_live_";
export const API_KEY_PATTERN = /^bw_live_[0-9A-Za-z]{32}$/;

export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function fromBase64(value: string): Uint8Array {
  const bin = atob(value);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Uniform base62 string; rejection sampling avoids modulo bias. */
export function randomBase62(length: number): string {
  let out = "";
  while (out.length < length) {
    const buf = crypto.getRandomValues(new Uint8Array(length * 2));
    for (const b of buf) {
      if (b >= 248) continue; // 248 = 62 * 4
      out += BASE62[b % 62];
      if (out.length === length) break;
    }
  }
  return out;
}

export function randomId(prefix: string): string {
  return `${prefix}_${randomBase62(20)}`;
}

export function generateApiKey(): string {
  return `${API_KEY_PREFIX}${randomBase62(32)}`;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Only the SHA-256 of an API key is stored. Keys carry 190 bits of entropy, so no salt is needed. */
export function hashApiKey(key: string): Promise<string> {
  return sha256Hex(key);
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] as number) ^ (b[i] as number);
  return diff === 0;
}

const keyCache = new Map<string, Promise<CryptoKey>>();

function importAesKey(secret: string): Promise<CryptoKey> {
  let key = keyCache.get(secret);
  if (!key) {
    const raw = fromBase64(secret.trim());
    if (raw.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must be 32 bytes, base64 encoded");
    key = crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    keyCache.set(secret, key);
  }
  return key;
}

/**
 * AES-256-GCM with a random 96-bit IV. `context` is bound as additional authenticated data so
 * a ciphertext copied onto another row fails to decrypt. Format: `v1.<iv>.<ciphertext>`.
 */
export async function encryptSecret(
  secret: string,
  plaintext: string,
  context: string,
): Promise<string> {
  const key = await importAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(context) },
    key,
    encoder.encode(plaintext),
  );
  return `v1.${toBase64(iv)}.${toBase64(new Uint8Array(ct))}`;
}

export async function decryptSecret(
  secret: string,
  payload: string,
  context: string,
): Promise<string> {
  const [version, iv, ct] = payload.split(".");
  if (version !== "v1" || !iv || !ct) throw new Error("Unsupported ciphertext format");
  const key = await importAesKey(secret);
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(iv), additionalData: encoder.encode(context) },
    key,
    fromBase64(ct),
  );
  return decoder.decode(pt);
}
