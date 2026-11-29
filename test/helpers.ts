import { lintParsed } from "../src/engine.js";
import { parseConfigSource } from "../src/load.js";
import { indexSources } from "../src/source-index.js";
import type { BindwiseOptions, Diagnostic } from "../src/types.js";

export const NOW = new Date("2026-11-29T00:00:00Z");

export function lintToml(
  toml: string,
  opts: {
    options?: Partial<BindwiseOptions>;
    code?: string;
    secrets?: string[];
    example?: string[];
  } = {},
): Diagnostic[] {
  const config = parseConfigSource("/repo/wrangler.toml", toml);
  return lintParsed(config, opts.options, {
    now: NOW,
    sources: opts.code ? indexSources([{ file: "/repo/src/index.ts", text: opts.code }]) : null,
    localSecrets: new Set(opts.secrets ?? []),
    devVarsExample: opts.example ? new Set(opts.example) : null,
  });
}

export function lintJsonc(jsonc: string, options?: Partial<BindwiseOptions>): Diagnostic[] {
  const config = parseConfigSource("/repo/wrangler.jsonc", jsonc);
  return lintParsed(config, options, { now: NOW });
}

export const ids = (diags: Diagnostic[]) => diags.map((d) => d.ruleId);
export const only = (diags: Diagnostic[], id: string) => diags.filter((d) => d.ruleId === id);

export const BASE = `name = "api"
main = "src/index.ts"
compatibility_date = "2026-11-01"
`;
