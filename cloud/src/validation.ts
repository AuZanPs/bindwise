import type { Context } from "hono";
import { z } from "zod";
import { DISCORD_HOOK, SLACK_HOOK } from "./alerts.js";

export const MAX_CONFIG_BYTES = 200_000;

const configFormat = z.enum(["toml", "json", "jsonc"]);
const envName = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "Environment names use letters, digits, - and _");

export const CheckoutSchema = z.object({
  plan: z.enum(["team", "business"]),
  email: z.email().max(254),
});

export const RevealSchema = z.object({
  ref: z.string().regex(/^[0-9A-Za-z]{24}$/, "Invalid checkout reference"),
});

const configText = z
  .string()
  .min(1, "Config is empty")
  .refine((s) => new TextEncoder().encode(s).length <= MAX_CONFIG_BYTES, "Config is larger than 200 KB");

export const CloudflareToken = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_.-]{20,400}$/, "That does not look like a Cloudflare API token");

export const CreateWorkerSchema = z.object({
  name: z.string().trim().min(1).max(80),
  accountId: z.string().trim().regex(/^[a-f0-9]{32}$/, "Account IDs are 32 lowercase hex characters"),
  script: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9_-]{0,62}$/, "Worker names are lowercase letters, digits, - and _")
    .optional(),
  env: envName.nullish(),
  config: configText,
  configFormat,
  cloudflareToken: CloudflareToken,
  checkNow: z.boolean().default(true),
});

export const UpdateConfigSchema = z.object({
  config: configText,
  configFormat: configFormat.optional(),
  env: envName.nullish(),
  commit: z
    .string()
    .regex(/^[0-9a-f]{7,64}$/i)
    .optional(),
  check: z.boolean().default(true),
});

export const UpdateTokenSchema = z.object({ cloudflareToken: CloudflareToken });

const hook = (pattern: RegExp, label: string) =>
  z
    .union([z.string().trim().regex(pattern, `Must be a ${label} incoming webhook URL`), z.literal(""), z.null()])
    .optional();

export const AlertsSchema = z.object({
  slackWebhookUrl: hook(SLACK_HOOK, "https://hooks.slack.com/services/…"),
  discordWebhookUrl: hook(DISCORD_HOOK, "https://discord.com/api/webhooks/…"),
});

export const RunsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z
    .string()
    .regex(/^\d{1,15}:run_[0-9A-Za-z]{20}$/)
    .optional(),
});

export type ParseResult<T> = { ok: true; data: T } | { ok: false; response: Response };

export function invalid(c: Context, error: z.ZodError): Response {
  return c.json(
    {
      error: "invalid_request",
      message: error.issues[0]?.message ?? "Invalid request",
      issues: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    },
    400,
  );
}

export async function parseJson<T extends z.ZodType>(c: Context, schema: T): Promise<ParseResult<z.infer<T>>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return { ok: false, response: c.json({ error: "invalid_json", message: "Body must be JSON" }, 400) };
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return { ok: false, response: invalid(c, parsed.error) };
  return { ok: true, data: parsed.data };
}
