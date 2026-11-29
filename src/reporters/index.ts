import { readFileSync } from "node:fs";
import pc from "picocolors";
import type { CheckResult } from "../types.js";
import {
  type Format,
  formatGithub,
  formatJson,
  formatMarkdown,
  formatSarif,
  plural,
  rel,
} from "./pure.js";

export * from "./pure.js";

function codeFrame(
  file: string,
  line: number,
  column: number,
  cache: Map<string, string[]>,
): string {
  let lines = cache.get(file);
  if (!lines) {
    try {
      lines = readFileSync(file, "utf8").split(/\r?\n/);
    } catch {
      lines = [];
    }
    cache.set(file, lines);
  }
  if (!lines.length) return "";
  const start = Math.max(1, line - 1);
  const end = Math.min(lines.length, line + 1);
  const width = String(end).length;
  const out: string[] = [];
  for (let n = start; n <= end; n++) {
    const text = lines[n - 1] ?? "";
    const gutter = String(n).padStart(width);
    if (n === line) {
      out.push(`  ${pc.red(">")} ${pc.dim(`${gutter} │`)} ${text}`);
      out.push(
        `    ${" ".repeat(width)} ${pc.dim("│")} ${" ".repeat(Math.max(0, column - 1))}${pc.red("^")}`,
      );
    } else {
      out.push(`    ${pc.dim(`${gutter} │ ${text}`)}`);
    }
  }
  return out.join("\n");
}

const SEV_STYLE = {
  error: (s: string) => pc.red(s),
  warning: (s: string) => pc.yellow(s),
  info: (s: string) => pc.cyan(s),
};

export function formatPretty(
  result: CheckResult,
  opts: { quiet?: boolean; frames?: boolean } = {},
): string {
  const out: string[] = [];
  const cache = new Map<string, string[]>();
  const configs = result.results.length;
  for (const r of result.results) {
    const diags = opts.quiet ? r.diagnostics.filter((d) => d.severity === "error") : r.diagnostics;
    if (!diags.length) continue;
    out.push("", pc.underline(pc.bold(rel(result.cwd, r.file))));
    let lastFrame = "";
    for (const d of diags) {
      const where = d.line
        ? `${rel(result.cwd, d.file)}:${d.line}:${d.column ?? 1}`
        : rel(result.cwd, d.file);
      const sev = SEV_STYLE[d.severity](d.severity.padEnd(7));
      out.push(`  ${sev} ${d.message}  ${pc.dim(`${d.ruleId} ${d.ruleName}`)}`);
      out.push(`          ${pc.dim(where)}`);
      const frameKey = `${d.file}:${d.line}`;
      if (opts.frames !== false && d.line && d.severity !== "info" && frameKey !== lastFrame) {
        const frame = codeFrame(d.file, d.line, d.column ?? 1, cache);
        if (frame) out.push(frame);
        lastFrame = frameKey;
      }
      if (d.hint) out.push(`          ${pc.dim("→")} ${d.hint}`);
    }
  }
  const { errorCount: e, warningCount: w, infoCount: i } = result;
  const shownInfo = opts.quiet ? 0 : i;
  const shownWarn = opts.quiet ? 0 : w;
  out.push("");
  if (configs === 0) {
    out.push(
      pc.yellow("No Wrangler config files found (wrangler.toml, wrangler.json, wrangler.jsonc)."),
    );
  } else if (e + shownWarn + shownInfo === 0) {
    out.push(`${pc.green("✓")} ${plural(configs, "config")} checked, no problems found.`);
  } else {
    const parts = [
      e ? pc.red(plural(e, "error")) : null,
      shownWarn ? pc.yellow(plural(shownWarn, "warning")) : null,
      shownInfo ? pc.cyan(plural(shownInfo, "info")) : null,
    ].filter(Boolean);
    out.push(
      `${e ? pc.red("✖") : pc.yellow("!")} ${parts.join(", ")} in ${plural(configs, "config")}.`,
    );
  }
  return out.join("\n");
}

export function format(result: CheckResult, fmt: Format, opts: { quiet?: boolean } = {}): string {
  switch (fmt) {
    case "json":
      return formatJson(result);
    case "sarif":
      return formatSarif(result);
    case "github":
      return formatGithub(result);
    case "markdown":
      return formatMarkdown(result);
    default:
      return formatPretty(result, opts);
  }
}
