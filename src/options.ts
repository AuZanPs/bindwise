import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DEFAULT_OPTIONS } from "./options-defaults.js";
import type { BindwiseOptions, Severity, Suppression } from "./types.js";

export { DEFAULT_OPTIONS };

const SEVERITIES = new Set<Severity>(["off", "info", "warning", "error"]);

export class OptionsError extends Error {
  constructor(
    public readonly file: string,
    message: string,
  ) {
    super(`${file}: ${message}`);
    this.name = "OptionsError";
  }
}

function asStringArray(file: string, key: string, value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) {
    throw new OptionsError(file, `"${key}" must be an array of strings`);
  }
  return value;
}

export function normalizeOptions(file: string, input: unknown): BindwiseOptions {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new OptionsError(file, "must be a JSON object");
  }
  const o = input as Record<string, unknown>;
  const out: BindwiseOptions = { ...DEFAULT_OPTIONS, rules: {}, suppress: [] };
  for (const key of Object.keys(o)) {
    if (
      ![
        "$schema",
        "rules",
        "productionEnvs",
        "sourceGlobs",
        "compatibilityMaxAgeDays",
        "ignore",
        "suppress",
      ].includes(key)
    ) {
      throw new OptionsError(file, `unknown option "${key}"`);
    }
  }
  if (o.rules !== undefined) {
    if (typeof o.rules !== "object" || o.rules === null || Array.isArray(o.rules)) {
      throw new OptionsError(file, `"rules" must be an object`);
    }
    for (const [rule, sev] of Object.entries(o.rules)) {
      if (typeof sev !== "string" || !SEVERITIES.has(sev as Severity)) {
        throw new OptionsError(file, `rule "${rule}" has invalid severity ${JSON.stringify(sev)}`);
      }
      out.rules[rule] = sev as Severity;
    }
  }
  if (o.productionEnvs !== undefined)
    out.productionEnvs = asStringArray(file, "productionEnvs", o.productionEnvs);
  if (o.sourceGlobs !== undefined)
    out.sourceGlobs = asStringArray(file, "sourceGlobs", o.sourceGlobs);
  if (o.ignore !== undefined) out.ignore = asStringArray(file, "ignore", o.ignore);
  if (o.compatibilityMaxAgeDays !== undefined) {
    if (typeof o.compatibilityMaxAgeDays !== "number" || o.compatibilityMaxAgeDays < 1) {
      throw new OptionsError(file, `"compatibilityMaxAgeDays" must be a positive number`);
    }
    out.compatibilityMaxAgeDays = o.compatibilityMaxAgeDays;
  }
  if (o.suppress !== undefined) {
    if (!Array.isArray(o.suppress)) throw new OptionsError(file, `"suppress" must be an array`);
    out.suppress = o.suppress.map((s, i): Suppression => {
      if (typeof s !== "object" || s === null)
        throw new OptionsError(file, `suppress[${i}] must be an object`);
      const entry = s as Record<string, unknown>;
      for (const k of Object.keys(entry)) {
        if (!["rule", "env", "binding", "file"].includes(k) || typeof entry[k] !== "string") {
          throw new OptionsError(file, `suppress[${i}].${k} is not a supported string field`);
        }
      }
      return entry as Suppression;
    });
  }
  return out;
}

/** Find bindwise.json (or package.json#bindwise) walking up from `start`. */
export function findOptionsFile(start: string): { file: string; data: unknown } | undefined {
  let dir = resolve(start);
  for (;;) {
    const own = join(dir, "bindwise.json");
    if (existsSync(own)) return { file: own, data: readJson(own) };
    const pkg = join(dir, "package.json");
    if (existsSync(pkg)) {
      const data = readJson(pkg) as Record<string, unknown>;
      if (data && typeof data === "object" && "bindwise" in data)
        return { file: pkg, data: data.bindwise };
    }
    if (existsSync(join(dir, ".git"))) return undefined;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new OptionsError(file, `could not parse JSON (${(err as Error).message})`);
  }
}

export function loadOptions(
  start: string,
  explicit?: string,
): { options: BindwiseOptions; file?: string } {
  if (explicit) {
    const file = resolve(explicit);
    if (!existsSync(file)) throw new OptionsError(file, "file not found");
    const data = readJson(file);
    const payload = file.endsWith("package.json")
      ? (data as Record<string, unknown>).bindwise
      : data;
    return { options: normalizeOptions(file, payload ?? {}), file };
  }
  const found = findOptionsFile(start);
  if (!found) return { options: { ...DEFAULT_OPTIONS } };
  return { options: normalizeOptions(found.file, found.data), file: found.file };
}
