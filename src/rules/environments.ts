import { KIND_LABELS } from "../bindings.js";
import { envLabel } from "../load.js";
import { defineRule } from "../rule.js";
import type { Binding, EnvBlock } from "../types.js";

const nonVar = (b: Binding) => b.kind !== "var" && b.kind !== "assets";

function names(block: EnvBlock, pred: (b: Binding) => boolean): Map<string, Binding> {
  const map = new Map<string, Binding>();
  for (const b of block.bindings) if (pred(b) && !map.has(b.name)) map.set(b.name, b);
  return map;
}

/**
 * Shared logic for BW001/BW002. A named environment should declare:
 *  - everything the top level declares (bindings are never inherited), and
 *  - if it is a production environment, everything any other named environment declares.
 */
function missingIn(
  ctx: Parameters<typeof envMissingBinding.check>[0],
  pred: (b: Binding) => boolean,
  emit: (env: EnvBlock, missing: Binding, from: EnvBlock) => void,
) {
  const top = names(ctx.config.top, pred);
  const named = ctx.config.envs.map((e) => ({ env: e, names: names(e, pred) }));
  for (const { env, names: own } of named) {
    const seen = new Set<string>();
    for (const [name, b] of top) {
      if (own.has(name)) continue;
      seen.add(name);
      emit(env, b, ctx.config.top);
    }
    if (!ctx.isProduction(env.name)) continue;
    for (const other of named) {
      if (other.env === env || ctx.isProduction(other.env.name)) continue;
      for (const [name, b] of other.names) {
        if (own.has(name) || seen.has(name)) continue;
        seen.add(name);
        emit(env, b, other.env);
      }
    }
  }
}

export const envMissingBinding = defineRule({
  id: "BW001",
  name: "env-missing-binding",
  severity: "error",
  summary:
    "A binding declared at the top level (or in another environment) is missing from a named environment.",
  check(ctx) {
    missingIn(ctx, nonVar, (env, b, from) => {
      ctx.report({
        env: env.name,
        binding: b.name,
        path: env.path,
        message: `${envLabel(env.name)} is missing ${KIND_LABELS[b.kind]} "${b.name}" (declared in ${envLabel(from.name)})`,
        hint: "Bindings are not inherited by environments. Re-declare it under this environment, pointing at that environment's resource.",
      });
    });
  },
});

export const envMissingVar = defineRule({
  id: "BW002",
  name: "env-missing-var",
  severity: "error",
  summary:
    "A var declared at the top level (or in another environment) is missing from a named environment.",
  check(ctx) {
    missingIn(
      ctx,
      (b) => b.kind === "var",
      (env, b, from) => {
        ctx.report({
          env: env.name,
          binding: b.name,
          path: [...env.path, "vars"],
          message: `${envLabel(env.name)} is missing var "${b.name}" (declared in ${envLabel(from.name)})`,
          hint: `"vars" is not inherited. Add it under ${envLabel(env.name)}.vars, or it will be undefined there at runtime.`,
        });
      },
    );
  },
});

export const serviceEnvTarget = defineRule({
  id: "BW003",
  name: "service-env-target",
  severity: "warning",
  summary: "A service binding inside a named environment targets the same Worker as the top level.",
  check(ctx) {
    const topName = typeof ctx.config.raw.name === "string" ? ctx.config.raw.name : undefined;
    const topServices = new Map(
      ctx.config.top.bindings
        .filter((b) => b.kind === "service")
        .map((b) => [b.name, b.raw.service]),
    );
    for (const env of ctx.config.envs) {
      if (env.name === null) continue;
      for (const b of env.bindings) {
        if (b.kind !== "service") continue;
        const target = b.raw.service;
        if (typeof target !== "string" || typeof b.raw.environment === "string") continue;
        if (target.endsWith(`-${env.name}`)) continue;
        const sameAsTop = topServices.get(b.name) === target;
        const selfTop = topName !== undefined && target === topName;
        if (!sameAsTop && !selfTop) continue;
        ctx.report({
          env: env.name,
          binding: b.name,
          path: b.path,
          message: `${envLabel(env.name)} service binding "${b.name}" targets "${target}", the same Worker as the top level`,
          hint: `Environments deploy as "<name>-<env>". Point it at "${target}-${env.name}" so ${env.name} doesn't call the top-level (often production) Worker.`,
        });
      }
    }
  },
});

export const sharedResource = defineRule({
  id: "BW004",
  name: "shared-resource",
  severity: "warning",
  summary: "A production environment shares a stateful resource with a non-production environment.",
  check(ctx) {
    const stateful = new Set(["kv", "d1", "r2", "queue", "hyperdrive", "vectorize"]);
    const prod = ctx.blocks.filter((b) => ctx.isProduction(b.name));
    const other = ctx.blocks.filter((b) => !ctx.isProduction(b.name));
    for (const p of prod) {
      for (const pb of p.bindings) {
        if (!stateful.has(pb.kind) || !pb.resource) continue;
        for (const o of other) {
          const hit = o.bindings.find((ob) => ob.kind === pb.kind && ob.resource === pb.resource);
          if (!hit) continue;
          ctx.report({
            env: o.name,
            binding: hit.name,
            path: hit.path,
            message: `${envLabel(o.name)} ${KIND_LABELS[hit.kind]} "${hit.name}" uses the same resource as ${envLabel(p.name)} (${pb.resource})`,
            hint: "Give each environment its own resource so test traffic can't read or overwrite production data.",
          });
        }
      }
    }
  },
});

export const assetsPartialOverride = defineRule({
  id: "BW014",
  name: "assets-partial-override",
  severity: "warning",
  summary: "An environment's assets block replaces the top-level one but drops fields it sets.",
  check(ctx) {
    const top = ctx.config.raw.assets;
    if (typeof top !== "object" || top === null) return;
    for (const env of ctx.config.envs) {
      const own = env.raw.assets;
      if (typeof own !== "object" || own === null) continue;
      const missing = Object.keys(top).filter((k) => !(k in own));
      if (missing.length === 0) continue;
      ctx.report({
        env: env.name,
        path: [...env.path, "assets"],
        message: `${envLabel(env.name)}.assets replaces the top-level assets block and drops ${missing.map((m) => `"${m}"`).join(", ")}`,
        hint: "An environment's assets block is not merged with the top level. Repeat every field you rely on.",
      });
    }
  },
});

export const workersDevProduction = defineRule({
  id: "BW015",
  name: "workers-dev-production",
  severity: "info",
  summary: "A production environment with routes still exposes a public workers.dev URL.",
  check(ctx) {
    for (const block of ctx.blocks) {
      if (!ctx.isProduction(block.name) || block.name === null) continue;
      const hasRoutes = block.raw.route !== undefined || block.raw.routes !== undefined;
      if (!hasRoutes) continue;
      const wd = block.raw.workers_dev ?? ctx.config.raw.workers_dev;
      if (wd === false) continue;
      ctx.report({
        env: block.name,
        path: block.path,
        message: `${envLabel(block.name)} has routes but workers_dev is not disabled, so it is also reachable on *.workers.dev`,
        hint: 'Set "workers_dev = false" if production should only be served from your routes.',
      });
    }
  },
});
