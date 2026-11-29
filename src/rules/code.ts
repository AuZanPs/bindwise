import { KIND_LABELS } from "../bindings.js";
import { envLabel } from "../load.js";
import { defineRule } from "../rule.js";
import { mask, secretReason } from "../secrets.js";

const basename = (p: string) => p.split(/[\\/]/).pop() ?? p;

function requiredSecrets(raw: Record<string, unknown>): string[] {
  const secrets = raw.secrets as Record<string, unknown> | undefined;
  const req = secrets?.required;
  return Array.isArray(req) ? req.filter((s): s is string => typeof s === "string") : [];
}

export const secretInVars = defineRule({
  id: "BW007",
  name: "secret-in-vars",
  severity: "error",
  summary:
    "A var looks like a secret. Vars are stored in plain text in your repo and the dashboard.",
  check(ctx) {
    for (const block of ctx.blocks) {
      for (const b of block.bindings) {
        if (b.kind !== "var") continue;
        const value = b.raw.value;
        const reason = secretReason(b.name, value);
        if (!reason) continue;
        ctx.report({
          env: block.name,
          binding: b.name,
          path: b.path,
          message: `${envLabel(block.name)} var "${b.name}" looks like a secret: ${reason} (${mask(String(value))})`,
          hint: `Remove it from config, rotate it if it was committed, and use "wrangler secret put ${b.name}" instead.`,
        });
      }
    }
  },
});

export const undeclaredBinding = defineRule({
  id: "BW011",
  name: "undeclared-binding",
  severity: "error",
  summary: "Source code reads a binding from env that no environment declares.",
  check(ctx) {
    if (!ctx.sources) return;
    const declared = new Set<string>(ctx.localSecrets);
    for (const block of ctx.blocks) {
      for (const b of block.bindings) declared.add(b.name);
      for (const s of requiredSecrets(block.raw)) declared.add(s);
    }
    for (const [name, at] of ctx.sources.usages) {
      if (declared.has(name)) continue;
      ctx.report({
        binding: name,
        file: at.file,
        line: at.line,
        message: `env.${name} is used in code but not declared in ${basename(ctx.config.file)}`,
        hint: `If it's a binding or var, declare it. If it's a secret, list it in secrets.required or .dev.vars.example so it's tracked.`,
      });
    }
  },
});

export const unusedBinding = defineRule({
  id: "BW012",
  name: "unused-binding",
  severity: "info",
  summary: "A binding is declared but never referenced in source code.",
  check(ctx) {
    if (!ctx.sources) return;
    const reported = new Set<string>();
    for (const block of ctx.blocks) {
      for (const b of block.bindings) {
        if (reported.has(b.name) || ctx.sources.tokens.has(b.name)) continue;
        if (b.kind === "assets") continue;
        reported.add(b.name);
        ctx.report({
          env: block.name,
          binding: b.name,
          path: b.path,
          message: `${KIND_LABELS[b.kind]} "${b.name}" is declared but never referenced in source`,
          hint: "Remove it if it's left over, or add the file that uses it to sourceGlobs.",
        });
      }
    }
  },
});

export const nodejsCompat = defineRule({
  id: "BW013",
  name: "nodejs-compat",
  severity: "warning",
  summary: "Source imports Node.js built-ins but nodejs_compat is not enabled.",
  check(ctx) {
    const hit = ctx.sources?.nodeImport;
    if (!hit) return;
    for (const block of ctx.blocks) {
      if (block.name !== null && block.raw.compatibility_flags === undefined) continue;
      const flags = (block.name === null ? ctx.config.raw : block.raw).compatibility_flags;
      const list = Array.isArray(flags) ? flags : [];
      if (list.includes("nodejs_compat") || list.includes("nodejs_compat_v2")) continue;
      ctx.report({
        env: block.name,
        file: hit.file,
        line: hit.line,
        message: `"${hit.module}" is imported but ${envLabel(block.name)} in ${basename(ctx.config.file)} doesn't enable nodejs_compat`,
        hint: 'Add "nodejs_compat" to compatibility_flags, or the import fails at build or runtime.',
      });
    }
  },
});

export const multipleConfigFiles = defineRule({
  id: "BW016",
  name: "multiple-config-files",
  severity: "warning",
  summary: "More than one Wrangler config file in the same directory.",
  check(ctx) {
    if (ctx.siblings.length === 0) return;
    ctx.report({
      line: 1,
      message: `${basename(ctx.config.file)} sits next to ${ctx.siblings.map((s) => basename(s)).join(", ")}`,
      hint: "Wrangler reads wrangler.json, then wrangler.jsonc, then wrangler.toml and ignores the rest. Delete the one you don't use.",
    });
  },
});

export const devVarsIgnored = defineRule({
  id: "BW017",
  name: "dev-vars-ignored",
  severity: "error",
  summary: "A local secrets file (.dev.vars or .env) is not covered by .gitignore.",
  check(ctx) {
    for (const { file, ignored } of ctx.localFiles) {
      if (ignored) continue;
      const name = basename(file);
      ctx.report({
        file,
        line: 1,
        message: `${name} holds local secrets but is not in .gitignore`,
        hint: `Add "${name.startsWith(".dev.vars") ? ".dev.vars*" : ".env*"}" to .gitignore and commit a ${name}.example with names only.`,
      });
    }
  },
});

export const secretsRequired = defineRule({
  id: "BW018",
  name: "secrets-required",
  severity: "warning",
  summary: "secrets.required is out of sync with .dev.vars.example or overlaps vars.",
  check(ctx) {
    const exampleKeys = ctx.devVarsExample;
    for (const block of ctx.blocks) {
      const required = requiredSecrets(block.raw);
      if (required.length === 0) continue;
      const vars = new Set(block.bindings.filter((b) => b.kind === "var").map((b) => b.name));
      for (const name of required) {
        if (vars.has(name)) {
          ctx.report({
            env: block.name,
            binding: name,
            path: [...block.path, "vars", name],
            escalate: true,
            message: `"${name}" is listed in secrets.required and also set in ${envLabel(block.name)}.vars`,
            hint: "A secret and a var can't share a name. Remove it from vars.",
          });
        } else if (exampleKeys && !exampleKeys.has(name)) {
          ctx.report({
            env: block.name,
            binding: name,
            path: [...block.path, "secrets"],
            message: `required secret "${name}" is missing from .dev.vars.example`,
            hint: "Keep .dev.vars.example in sync so new contributors know which secrets to set.",
          });
        }
      }
    }
  },
});
