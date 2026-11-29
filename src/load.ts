import { type ParseError, parse as parseJsonc, printParseErrorCode } from "jsonc-parser";
import { parse as parseToml } from "smol-toml";
import { extractBindings } from "./bindings.js";
import { createJsonLocator, createTomlLocator } from "./locate.js";
import type { ConfigFormat, EnvBlock, WranglerConfig } from "./types.js";

/** Wrangler resolves config files in this order. */
export const CONFIG_FILENAMES = ["wrangler.json", "wrangler.jsonc", "wrangler.toml"] as const;

export class ConfigParseError extends Error {
  constructor(
    public readonly file: string,
    message: string,
    public readonly line?: number,
    public readonly column?: number,
  ) {
    super(message);
    this.name = "ConfigParseError";
  }
}

const basename = (p: string) => p.split(/[\\/]/).pop() ?? p;
const dirname = (p: string) => {
  const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return i <= 0 ? (i === 0 ? "/" : ".") : p.slice(0, i);
};

export function formatOf(file: string): ConfigFormat {
  const name = basename(file);
  if (name.endsWith(".toml")) return "toml";
  if (name.endsWith(".jsonc")) return "jsonc";
  return "json";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function lineCol(source: string, offset: number) {
  const before = source.slice(0, offset);
  const line = before.split("\n").length;
  return { line, column: offset - before.lastIndexOf("\n") };
}

export function parseConfigSource(file: string, source: string): WranglerConfig {
  const format = formatOf(file);
  let raw: unknown;
  if (format === "toml") {
    try {
      raw = parseToml(source);
    } catch (err) {
      const e = err as { message?: string; line?: number; column?: number };
      throw new ConfigParseError(
        file,
        (e.message ?? String(err)).split("\n")[0] ?? "Invalid TOML",
        e.line,
        e.column,
      );
    }
  } else {
    const errors: ParseError[] = [];
    raw = parseJsonc(source, errors, { allowTrailingComma: true, disallowComments: false });
    const first = errors[0];
    if (first) {
      const { line, column } = lineCol(source, first.offset);
      throw new ConfigParseError(
        file,
        `Invalid JSON: ${printParseErrorCode(first.error)}`,
        line,
        column,
      );
    }
  }
  if (!isRecord(raw)) throw new ConfigParseError(file, "Config must be an object at the top level");

  const top: EnvBlock = { name: null, raw, bindings: extractBindings(raw, []), path: [] };
  const envs: EnvBlock[] = [];
  if (isRecord(raw.env)) {
    for (const [name, block] of Object.entries(raw.env)) {
      if (!isRecord(block)) continue;
      const path = ["env", name];
      envs.push({ name, raw: block, bindings: extractBindings(block, path), path });
    }
  }

  const locate = format === "toml" ? createTomlLocator(source) : createJsonLocator(source);
  return { file, dir: dirname(file), format, source, raw, top, envs, locate };
}

/** Display label for an environment. */
export function envLabel(name: string | null): string {
  return name === null ? "top-level" : `env.${name}`;
}
