import { KIND_LABELS } from "../bindings.js";
import { envLabel } from "../load.js";
import { defineRule } from "../rule.js";

export const missingResourceId = defineRule({
  id: "BW005",
  name: "missing-resource-id",
  severity: "warning",
  summary:
    "A KV, D1, R2 or Hyperdrive binding has no resource id, so a deploy can create a new empty resource.",
  check(ctx) {
    const required: Record<string, string> = {
      kv: "id",
      d1: "database_id",
      r2: "bucket_name",
      hyperdrive: "id",
    };
    for (const block of ctx.blocks) {
      for (const b of block.bindings) {
        const field = required[b.kind];
        if (!field) continue;
        const value = b.raw[field];
        if (typeof value === "string" && value.length > 0) continue;
        ctx.report({
          env: block.name,
          binding: b.name,
          path: b.path,
          message: `${envLabel(block.name)} ${KIND_LABELS[b.kind]} "${b.name}" has no ${field}`,
          hint:
            b.kind === "hyperdrive"
              ? "Hyperdrive bindings need the id of an existing configuration."
              : `Without ${field}, Wrangler's automatic provisioning creates a brand-new empty resource on deploy instead of using your existing data. Pin the id.`,
        });
      }
    }
  },
});

export const remoteBinding = defineRule({
  id: "BW006",
  name: "remote-binding",
  severity: "warning",
  summary:
    "A binding has remote: true, so local development reads and writes the deployed resource.",
  check(ctx) {
    const prodResources = new Set<string>();
    for (const block of ctx.blocks) {
      if (!ctx.isProduction(block.name)) continue;
      for (const b of block.bindings) if (b.resource) prodResources.add(`${b.kind}:${b.resource}`);
    }
    for (const block of ctx.blocks) {
      for (const b of block.bindings) {
        if (!b.remote) continue;
        const hitsProd = b.resource !== undefined && prodResources.has(`${b.kind}:${b.resource}`);
        ctx.report({
          env: block.name,
          binding: b.name,
          path: b.path,
          escalate: hitsProd && !ctx.isProduction(block.name),
          message: hitsProd
            ? `${envLabel(block.name)} ${KIND_LABELS[b.kind]} "${b.name}" is remote and points at a production resource`
            : `${envLabel(block.name)} ${KIND_LABELS[b.kind]} "${b.name}" is remote, so wrangler dev uses the deployed resource`,
          hint: hitsProd
            ? "Local test writes will land in production data. Point local development at a separate resource."
            : "That's fine for read-only data or a dedicated dev resource; make sure it isn't shared with production.",
        });
      }
    }
  },
});

export const duplicateBinding = defineRule({
  id: "BW010",
  name: "duplicate-binding",
  severity: "error",
  summary: "Two bindings share a name in the same environment.",
  check(ctx) {
    for (const block of ctx.blocks) {
      const seen = new Map<string, string>();
      for (const b of block.bindings) {
        const prev = seen.get(b.name);
        if (prev) {
          ctx.report({
            env: block.name,
            binding: b.name,
            path: b.path,
            message: `${envLabel(block.name)} declares "${b.name}" twice (${prev} and ${KIND_LABELS[b.kind]})`,
            hint: "Binding names share one namespace on env. Only one of them will be reachable.",
          });
        } else {
          seen.set(b.name, KIND_LABELS[b.kind]);
        }
      }
    }
  },
});

export const doMissingMigration = defineRule({
  id: "BW009",
  name: "do-missing-migration",
  severity: "error",
  summary: "A Durable Object binding for a local class has no migration that creates the class.",
  check(ctx) {
    const created = new Set<string>();
    const collect = (raw: Record<string, unknown>) => {
      const migrations = raw.migrations;
      if (!Array.isArray(migrations)) return;
      for (const m of migrations) {
        if (typeof m !== "object" || m === null) continue;
        const rec = m as Record<string, unknown>;
        for (const key of ["new_classes", "new_sqlite_classes"]) {
          const list = rec[key];
          if (Array.isArray(list)) for (const c of list) if (typeof c === "string") created.add(c);
        }
        for (const key of ["renamed_classes", "transferred_classes"]) {
          const list = rec[key];
          if (!Array.isArray(list)) continue;
          for (const r of list) {
            const to = (r as Record<string, unknown> | null)?.to;
            if (typeof to === "string") created.add(to);
          }
        }
      }
    };
    for (const block of ctx.blocks) collect(block.raw);
    const reported = new Set<string>();
    for (const block of ctx.blocks) {
      for (const b of block.bindings) {
        if (b.kind !== "durable_object" || typeof b.raw.script_name === "string") continue;
        const cls = b.raw.class_name;
        if (typeof cls !== "string" || created.has(cls) || reported.has(cls)) continue;
        reported.add(cls);
        ctx.report({
          env: block.name,
          binding: b.name,
          path: b.path,
          message: `Durable Object class "${cls}" (binding "${b.name}") has no migration that creates it`,
          hint: `Add a migration, e.g. [[migrations]] tag = "v1" new_sqlite_classes = ["${cls}"]. Deploys fail without one.`,
        });
      }
    }
  },
});

export const compatibilityDate = defineRule({
  id: "BW008",
  name: "compatibility-date",
  severity: "warning",
  summary:
    "compatibility_date is missing, in the future, or older than the configured maximum age.",
  check(ctx) {
    for (const block of ctx.blocks) {
      const own = block.raw.compatibility_date;
      if (block.name !== null && own === undefined) continue; // inherited
      const path = [...block.path, "compatibility_date"];
      if (own === undefined) {
        ctx.report({
          env: block.name,
          path: block.path,
          escalate: true,
          message: "compatibility_date is missing",
          hint: "Wrangler requires it to deploy. Set it to today's date and keep it current.",
        });
        continue;
      }
      const value = own instanceof Date ? own.toISOString().slice(0, 10) : String(own);
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
      if (!m) {
        ctx.report({
          env: block.name,
          path,
          escalate: true,
          message: `compatibility_date "${value}" is not a YYYY-MM-DD date`,
        });
        continue;
      }
      const date = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      const ageDays = Math.floor((ctx.now.getTime() - date) / 86_400_000);
      if (ageDays < -1) {
        ctx.report({
          env: block.name,
          path,
          escalate: true,
          message: `compatibility_date ${value} is in the future`,
          hint: "Deploys are rejected when the date is later than the runtime supports.",
        });
      } else if (ageDays > ctx.options.compatibilityMaxAgeDays) {
        ctx.report({
          env: block.name,
          path,
          message: `compatibility_date ${value} is ${ageDays} days old`,
          hint: "Old dates keep runtime behaviour frozen and miss fixes. Review the compatibility flags changelog and move the date forward.",
        });
      }
    }
  },
});
