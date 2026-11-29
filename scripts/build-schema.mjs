// Generates schema.json (editor autocomplete for bindwise.json) from the rule registry.
import { writeFileSync } from "node:fs";
import { RULES } from "../dist/index.js";

const severity = { enum: ["off", "info", "warning", "error"] };
const ruleProps = {};
for (const r of RULES) {
  ruleProps[r.id] = {
    ...severity,
    description: `${r.name}: ${r.summary} (default: ${r.severity})`,
  };
  ruleProps[r.name] = {
    ...severity,
    description: `${r.id}: ${r.summary} (default: ${r.severity})`,
  };
}

const schema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  $id: "https://unpkg.com/bindwise/schema.json",
  title: "Bindwise configuration",
  type: "object",
  additionalProperties: false,
  properties: {
    $schema: { type: "string" },
    rules: {
      type: "object",
      description: "Rule severities by id (BW001) or name (env-missing-binding).",
      properties: ruleProps,
      additionalProperties: false,
    },
    productionEnvs: {
      type: "array",
      items: { type: "string" },
      default: ["production", "prod", "live"],
      description: "Environment names treated as production.",
    },
    sourceGlobs: {
      type: "array",
      items: { type: "string" },
      default: ["src/**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}"],
      description: "Source files (relative to each Wrangler config) used for code checks.",
    },
    compatibilityMaxAgeDays: {
      type: "number",
      minimum: 1,
      default: 365,
      description: "How old compatibility_date may get before BW008 warns.",
    },
    ignore: { type: "array", items: { type: "string" }, description: "Globs of configs to skip." },
    suppress: {
      type: "array",
      description: "Silence specific findings.",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          rule: { type: "string" },
          env: { type: "string", description: 'Environment name, or "top-level".' },
          binding: { type: "string" },
          file: { type: "string", description: "Config path relative to the working directory." },
        },
      },
    },
  },
};

writeFileSync(new URL("../schema.json", import.meta.url), `${JSON.stringify(schema, null, 2)}\n`);
console.log(`schema.json written (${RULES.length} rules)`);
