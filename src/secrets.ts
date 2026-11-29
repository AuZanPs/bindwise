const SECRET_NAME_RE =
  /(SECRET|TOKEN|PASSWORD|PASSWD|PASSPHRASE|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY|CLIENT_?SECRET|CREDENTIAL|AUTH_?KEY|SIGNING_?KEY|WEBHOOK_?SECRET|DSN)$|^(SECRET|TOKEN|PASSWORD|API_?KEY|PRIVATE_?KEY)_/i;

const SECRET_VALUE_PATTERNS: Array<[RegExp, string]> = [
  [/^sk_(live|test)_[0-9A-Za-z]{16,}$/, "a Stripe secret key"],
  [/^rk_(live|test)_[0-9A-Za-z]{16,}$/, "a Stripe restricted key"],
  [/^whsec_[0-9A-Za-z]{16,}$/, "a webhook signing secret"],
  [/^gh[pousr]_[0-9A-Za-z]{30,}$/, "a GitHub token"],
  [/^github_pat_[0-9A-Za-z_]{40,}$/, "a GitHub token"],
  [/^xox[abposr]-[0-9A-Za-z-]{10,}$/, "a Slack token"],
  [/^AKIA[0-9A-Z]{16}$/, "an AWS access key"],
  [/^AIza[0-9A-Za-z_-]{35}$/, "a Google API key"],
  [/^SG\.[0-9A-Za-z_-]{16,}\.[0-9A-Za-z_-]{16,}$/, "a SendGrid key"],
  [/^re_[0-9A-Za-z_]{20,}$/, "a Resend key"],
  [/^sk-(proj-|ant-)?[0-9A-Za-z_-]{20,}$/, "an AI provider key"],
  [/^eyJ[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}$/, "a JWT"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "a private key"],
  [/^[a-z]+:\/\/[^:/\s]+:[^@/\s]{6,}@/, "a URL with an embedded password"],
];

const PLACEHOLDER_RE =
  /^(|<.*>|\$\{.*\}|x+|\*+|changeme|change-me|todo|replace[-_ ]?me|your[-_ ].*|placeholder|none|null|false|true|dev|test|example)$/i;

export function shannonEntropy(value: string): number {
  const counts = new Map<string, number>();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) {
    const p = n / value.length;
    h -= p * Math.log2(p);
  }
  return h;
}

/** Returns a reason when a var looks like it holds a secret. Never returns the value itself. */
export function secretReason(name: string, value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.trim();
  for (const [re, label] of SECRET_VALUE_PATTERNS)
    if (re.test(v)) return `its value looks like ${label}`;
  if (PLACEHOLDER_RE.test(v) || /^\d+$/.test(v) || v.length < 8) return undefined;
  if (SECRET_NAME_RE.test(name)) return "its name suggests a secret";
  const isUrlOrPath = /^(https?:\/\/|\/|\.\/)/.test(v) || v.includes(" ");
  if (!isUrlOrPath && v.length >= 24 && /^[A-Za-z0-9+/=_-]+$/.test(v) && shannonEntropy(v) > 4.2) {
    return "its value is a long high-entropy string";
  }
  return undefined;
}

export function mask(value: string): string {
  return value.length <= 6 ? "******" : `${value.slice(0, 4)}…(${value.length} chars)`;
}
