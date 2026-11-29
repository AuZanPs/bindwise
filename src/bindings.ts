import type { Binding, BindingKind, PathSegment } from "./types.js";

interface BindingSpec {
  kind: BindingKind;
  /** Key path in the Wrangler config. */
  key: string[];
  shape: "array" | "object";
  nameField: string;
  resourceFields?: string[];
}

/**
 * Every binding Wrangler reads from config. All of these are non-inheritable:
 * a named environment gets none of the top-level ones (assets is handled separately,
 * because it is inherited until an environment overrides it).
 */
export const BINDING_SPECS: BindingSpec[] = [
  {
    kind: "kv",
    key: ["kv_namespaces"],
    shape: "array",
    nameField: "binding",
    resourceFields: ["id"],
  },
  {
    kind: "d1",
    key: ["d1_databases"],
    shape: "array",
    nameField: "binding",
    resourceFields: ["database_id"],
  },
  {
    kind: "r2",
    key: ["r2_buckets"],
    shape: "array",
    nameField: "binding",
    resourceFields: ["bucket_name"],
  },
  {
    kind: "durable_object",
    key: ["durable_objects", "bindings"],
    shape: "array",
    nameField: "name",
    resourceFields: ["class_name"],
  },
  {
    kind: "service",
    key: ["services"],
    shape: "array",
    nameField: "binding",
    resourceFields: ["service"],
  },
  {
    kind: "queue",
    key: ["queues", "producers"],
    shape: "array",
    nameField: "binding",
    resourceFields: ["queue"],
  },
  {
    kind: "analytics_engine",
    key: ["analytics_engine_datasets"],
    shape: "array",
    nameField: "binding",
    resourceFields: ["dataset"],
  },
  { kind: "ai", key: ["ai"], shape: "object", nameField: "binding" },
  { kind: "browser", key: ["browser"], shape: "object", nameField: "binding" },
  {
    kind: "vectorize",
    key: ["vectorize"],
    shape: "array",
    nameField: "binding",
    resourceFields: ["index_name"],
  },
  {
    kind: "hyperdrive",
    key: ["hyperdrive"],
    shape: "array",
    nameField: "binding",
    resourceFields: ["id"],
  },
  { kind: "images", key: ["images"], shape: "object", nameField: "binding" },
  { kind: "version_metadata", key: ["version_metadata"], shape: "object", nameField: "binding" },
  {
    kind: "send_email",
    key: ["send_email"],
    shape: "array",
    nameField: "name",
    resourceFields: ["destination_address"],
  },
  {
    kind: "mtls_certificate",
    key: ["mtls_certificates"],
    shape: "array",
    nameField: "binding",
    resourceFields: ["certificate_id"],
  },
  {
    kind: "workflow",
    key: ["workflows"],
    shape: "array",
    nameField: "binding",
    resourceFields: ["name"],
  },
  {
    kind: "dispatch_namespace",
    key: ["dispatch_namespaces"],
    shape: "array",
    nameField: "binding",
    resourceFields: ["namespace"],
  },
  {
    kind: "pipeline",
    key: ["pipelines"],
    shape: "array",
    nameField: "binding",
    resourceFields: ["pipeline"],
  },
  {
    kind: "secrets_store_secret",
    key: ["secrets_store_secrets"],
    shape: "array",
    nameField: "binding",
    resourceFields: ["store_id", "secret_name"],
  },
  {
    kind: "rate_limit",
    key: ["ratelimits"],
    shape: "array",
    nameField: "name",
    resourceFields: ["namespace_id"],
  },
];

/** Kinds that point at a stateful resource whose identity matters for isolation checks. */
export const STATEFUL_KINDS = new Set<BindingKind>([
  "kv",
  "d1",
  "r2",
  "queue",
  "hyperdrive",
  "vectorize",
]);

export const KIND_LABELS: Record<BindingKind, string> = {
  var: "var",
  kv: "KV namespace",
  d1: "D1 database",
  r2: "R2 bucket",
  durable_object: "Durable Object",
  service: "service binding",
  queue: "Queue producer",
  analytics_engine: "Analytics Engine dataset",
  ai: "Workers AI",
  browser: "Browser Rendering",
  vectorize: "Vectorize index",
  hyperdrive: "Hyperdrive",
  images: "Images",
  version_metadata: "version metadata",
  send_email: "Email",
  mtls_certificate: "mTLS certificate",
  workflow: "Workflow",
  dispatch_namespace: "dispatch namespace",
  pipeline: "Pipeline",
  secrets_store_secret: "Secrets Store secret",
  rate_limit: "rate limiter",
  assets: "static assets",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getIn(obj: Record<string, unknown>, key: string[]): unknown {
  let cur: unknown = obj;
  for (const k of key) {
    if (!isRecord(cur)) return undefined;
    cur = cur[k];
  }
  return cur;
}

function resourceOf(
  raw: Record<string, unknown>,
  fields: string[] | undefined,
): string | undefined {
  if (!fields) return undefined;
  const parts = fields.map((f) => raw[f]).filter((v) => typeof v === "string" && v.length > 0);
  return parts.length === fields.length ? parts.join("/") : undefined;
}

/** Extract every binding declared directly in one environment block. */
export function extractBindings(block: Record<string, unknown>, base: PathSegment[]): Binding[] {
  const out: Binding[] = [];

  const vars = block.vars;
  if (isRecord(vars)) {
    for (const [name, value] of Object.entries(vars)) {
      out.push({
        kind: "var",
        name,
        resource: undefined,
        remote: false,
        raw: { value },
        path: [...base, "vars", name],
      });
    }
  }

  for (const spec of BINDING_SPECS) {
    const value = getIn(block, spec.key);
    if (spec.shape === "object") {
      if (isRecord(value) && typeof value[spec.nameField] === "string") {
        out.push({
          kind: spec.kind,
          name: value[spec.nameField] as string,
          resource: resourceOf(value, spec.resourceFields),
          remote: value.remote === true,
          raw: value,
          path: [...base, ...spec.key],
        });
      }
      continue;
    }
    if (!Array.isArray(value)) continue;
    value.forEach((item, index) => {
      if (!isRecord(item)) return;
      const name = item[spec.nameField];
      if (typeof name !== "string" || name.length === 0) return;
      let resource = resourceOf(item, spec.resourceFields);
      if (spec.kind === "durable_object" && resource && typeof item.script_name === "string") {
        resource = `${item.script_name}#${resource}`;
      }
      out.push({
        kind: spec.kind,
        name,
        resource,
        remote: item.remote === true,
        raw: item,
        path: [...base, ...spec.key, index],
      });
    });
  }

  const assets = block.assets;
  if (isRecord(assets) && typeof assets.binding === "string") {
    out.push({
      kind: "assets",
      name: assets.binding,
      resource: undefined,
      remote: false,
      raw: assets,
      path: [...base, "assets"],
    });
  }

  return out;
}
