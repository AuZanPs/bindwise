import { envLabel } from "./load.js";
import type { Binding, BindingKind, EnvBlock, WranglerConfig } from "./types.js";

/** Cloudflare API binding `type` → Bindwise kind, plus the field that holds the resource. */
const API_KINDS: Record<string, { kind: BindingKind | "secret" | "json"; field?: string }> = {
  plain_text: { kind: "var", field: "text" },
  json: { kind: "json", field: "json" },
  secret_text: { kind: "secret" },
  kv_namespace: { kind: "kv", field: "namespace_id" },
  d1: { kind: "d1", field: "id" },
  r2_bucket: { kind: "r2", field: "bucket_name" },
  durable_object_namespace: { kind: "durable_object", field: "class_name" },
  service: { kind: "service", field: "service" },
  queue: { kind: "queue", field: "queue_name" },
  analytics_engine: { kind: "analytics_engine", field: "dataset" },
  ai: { kind: "ai" },
  browser: { kind: "browser" },
  vectorize: { kind: "vectorize", field: "index_name" },
  hyperdrive: { kind: "hyperdrive", field: "id" },
  images: { kind: "images" },
  version_metadata: { kind: "version_metadata" },
  send_email: { kind: "send_email" },
  mtls_certificate: { kind: "mtls_certificate", field: "certificate_id" },
  workflow: { kind: "workflow", field: "workflow_name" },
  dispatch_namespace: { kind: "dispatch_namespace", field: "namespace" },
  pipelines: { kind: "pipeline", field: "pipeline" },
  secrets_store_secret: { kind: "secrets_store_secret" },
  ratelimit: { kind: "rate_limit", field: "namespace_id" },
  assets: { kind: "assets" },
};

export interface DeployedBinding {
  name: string;
  type: string;
  [key: string]: unknown;
}

export interface DeployedSettings {
  bindings?: DeployedBinding[];
  compatibility_date?: string;
  compatibility_flags?: string[];
}

export type DriftKind =
  | "missing-in-deployment"
  | "only-in-deployment"
  | "kind-mismatch"
  | "resource-mismatch"
  | "value-mismatch"
  | "secret-missing"
  | "secret-untracked"
  | "compatibility-date"
  | "compatibility-flags";

export interface DriftItem {
  kind: DriftKind;
  severity: "error" | "warning" | "info";
  binding?: string;
  message: string;
}

export interface DriftReport {
  script: string;
  env: string | null;
  items: DriftItem[];
}

function configResource(b: Binding): string | undefined {
  // Durable Object resources carry "script#Class"; the API reports the class separately.
  if (b.kind === "durable_object")
    return typeof b.raw.class_name === "string" ? b.raw.class_name : undefined;
  if (b.kind === "var")
    return typeof b.raw.value === "string" ? b.raw.value : JSON.stringify(b.raw.value);
  if (b.kind === "workflow") return typeof b.raw.name === "string" ? b.raw.name : undefined;
  if (b.kind === "secrets_store_secret") return b.resource;
  return b.resource;
}

function deployedResource(d: DeployedBinding, field: string | undefined): string | undefined {
  if (
    d.type === "secrets_store_secret" &&
    typeof d.store_id === "string" &&
    typeof d.secret_name === "string"
  ) {
    return `${d.store_id}/${d.secret_name}`;
  }
  if (!field) return undefined;
  const v = d[field];
  if (v === undefined || v === null) return undefined;
  return typeof v === "string" ? v : JSON.stringify(v);
}

export function scriptNameFor(config: WranglerConfig, env: EnvBlock): string | undefined {
  if (typeof env.raw.name === "string") return env.raw.name;
  const base = config.raw.name;
  if (typeof base !== "string") return undefined;
  return env.name === null ? base : `${base}-${env.name}`;
}

/** Compare one environment of a config with the settings of the deployed Worker. */
export function diffDeployment(
  config: WranglerConfig,
  env: EnvBlock,
  deployed: DeployedSettings,
): DriftReport {
  const items: DriftItem[] = [];
  const label = envLabel(env.name);
  const deployedByName = new Map((deployed.bindings ?? []).map((b) => [b.name, b]));
  const required = new Set<string>();
  for (const block of [config.top, env]) {
    const req = (block.raw.secrets as Record<string, unknown> | undefined)?.required;
    if (Array.isArray(req)) for (const s of req) if (typeof s === "string") required.add(s);
  }

  for (const b of env.bindings) {
    const d = deployedByName.get(b.name);
    if (!d) {
      items.push({
        kind: "missing-in-deployment",
        severity: "error",
        binding: b.name,
        message: `"${b.name}" is in ${label} config but not on the deployed Worker; the next deploy will add it, or the last deploy didn't use this config`,
      });
      continue;
    }
    const spec = API_KINDS[d.type];
    const deployedKind = spec?.kind;
    const varLike = b.kind === "var" && (deployedKind === "var" || deployedKind === "json");
    if (!varLike && deployedKind !== b.kind) {
      items.push({
        kind: "kind-mismatch",
        severity: "error",
        binding: b.name,
        message: `"${b.name}" is a ${b.kind} in config but a ${d.type} binding on the deployed Worker`,
      });
      deployedByName.delete(b.name);
      continue;
    }
    const want = configResource(b);
    const have = deployedResource(d, spec?.field);
    if (want !== undefined && have !== undefined && want !== have) {
      items.push({
        kind: b.kind === "var" ? "value-mismatch" : "resource-mismatch",
        severity: b.kind === "var" ? "warning" : "error",
        binding: b.name,
        message:
          b.kind === "var"
            ? `var "${b.name}" differs: config "${want}", deployed "${have}" (edited in the dashboard? the next deploy overwrites it)`
            : `"${b.name}" points at ${want} in config but ${have} on the deployed Worker`,
      });
    }
    deployedByName.delete(b.name);
  }

  for (const name of required) {
    const d = deployedByName.get(name);
    if (!d) {
      items.push({
        kind: "secret-missing",
        severity: "error",
        binding: name,
        message: `required secret "${name}" is not set on the deployed Worker (run wrangler secret put ${name}${env.name ? ` --env ${env.name}` : ""})`,
      });
    }
    deployedByName.delete(name);
  }

  for (const d of deployedByName.values()) {
    if (d.type === "secret_text") {
      items.push({
        kind: "secret-untracked",
        severity: "info",
        binding: d.name,
        message: `secret "${d.name}" exists on the deployed Worker but isn't listed in secrets.required`,
      });
    } else {
      items.push({
        kind: "only-in-deployment",
        severity: "warning",
        binding: d.name,
        message: `"${d.name}" (${d.type}) exists on the deployed Worker but not in ${label} config; the next deploy removes it`,
      });
    }
  }

  const ownDate = env.raw.compatibility_date ?? config.raw.compatibility_date;
  const date = ownDate instanceof Date ? ownDate.toISOString().slice(0, 10) : ownDate;
  if (
    typeof date === "string" &&
    deployed.compatibility_date &&
    deployed.compatibility_date !== date
  ) {
    items.push({
      kind: "compatibility-date",
      severity: "warning",
      message: `compatibility_date is ${date} in config but ${deployed.compatibility_date} on the deployed Worker`,
    });
  }
  const flags = (env.raw.compatibility_flags ?? config.raw.compatibility_flags) as unknown;
  if (Array.isArray(flags) && deployed.compatibility_flags) {
    const a = [...flags].map(String).sort().join(",");
    const b = [...deployed.compatibility_flags].sort().join(",");
    if (a !== b) {
      items.push({
        kind: "compatibility-flags",
        severity: "warning",
        message: `compatibility_flags differ: config [${a}], deployed [${b}]`,
      });
    }
  }

  return { script: scriptNameFor(config, env) ?? "(unknown)", env: env.name, items };
}

export class CloudflareApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "CloudflareApiError";
  }
}

export interface FetchSettingsOptions {
  accountId: string;
  apiToken: string;
  script: string;
  fetch?: typeof fetch;
  baseUrl?: string;
}

/** Read-only: GET /accounts/{account_id}/workers/scripts/{script_name}/settings */
export async function fetchDeployedSettings(opts: FetchSettingsOptions): Promise<DeployedSettings> {
  const f = opts.fetch ?? fetch;
  const base = opts.baseUrl ?? "https://api.cloudflare.com/client/v4";
  const url = `${base}/accounts/${encodeURIComponent(opts.accountId)}/workers/scripts/${encodeURIComponent(opts.script)}/settings`;
  const res = await f(url, {
    headers: { Authorization: `Bearer ${opts.apiToken}`, "User-Agent": "bindwise" },
  });
  let body: { success?: boolean; result?: DeployedSettings; errors?: Array<{ message?: string }> } =
    {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    // fall through
  }
  if (!res.ok || body.success === false || !body.result) {
    const detail = body.errors
      ?.map((e) => e.message)
      .filter(Boolean)
      .join("; ");
    const hint =
      res.status === 404
        ? ` (no Worker named "${opts.script}"; pass --script if it's deployed under another name)`
        : res.status === 401 || res.status === 403
          ? " (the token needs Workers Scripts: Read on this account)"
          : "";
    throw new CloudflareApiError(
      res.status,
      `Cloudflare API ${res.status}${detail ? `: ${detail}` : ""}${hint}`,
    );
  }
  // Secret values are never needed; drop them in case the API ever returns them.
  for (const b of body.result.bindings ?? []) if (b.type === "secret_text") delete b.text;
  return body.result;
}
