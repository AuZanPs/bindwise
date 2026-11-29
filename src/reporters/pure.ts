import { docsUrl } from "../rule.js";
import { RULES } from "../rules/index.js";
import type { CheckResult, Diagnostic } from "../types.js";

export type Format = "pretty" | "json" | "sarif" | "github" | "markdown";
export const FORMATS: Format[] = ["pretty", "json", "sarif", "github", "markdown"];

declare const __BINDWISE_VERSION__: string;
export const VERSION: string =
  typeof __BINDWISE_VERSION__ === "string" ? __BINDWISE_VERSION__ : "0.0.0";

/** Path relative to cwd with forward slashes; pure so it also works outside Node. */
export function rel(cwd: string, file: string): string {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const c = norm(cwd);
  const f = norm(file);
  return f.startsWith(`${c}/`) ? f.slice(c.length + 1) : f;
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function formatJson(result: CheckResult): string {
  return JSON.stringify(
    {
      version: VERSION,
      summary: {
        configs: result.results.length,
        errors: result.errorCount,
        warnings: result.warningCount,
        infos: result.infoCount,
      },
      results: result.results.map((r) => ({
        file: rel(result.cwd, r.file),
        format: r.format,
        diagnostics: r.diagnostics.map((d) => ({ ...d, file: rel(result.cwd, d.file) })),
      })),
    },
    null,
    2,
  );
}

const SARIF_LEVEL = { error: "error", warning: "warning", info: "note" } as const;

export function formatSarif(result: CheckResult): string {
  const all = result.results.flatMap((r) => r.diagnostics);
  const rules = RULES.map((r) => ({
    id: r.id,
    name: r.name,
    shortDescription: { text: r.summary },
    helpUri: docsUrl(r),
    defaultConfiguration: { level: SARIF_LEVEL[r.severity] },
  }));
  const sarif = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "bindwise",
            version: VERSION,
            informationUri: "https://auzanps.github.io/bindwise/",
            rules,
          },
        },
        results: all.map((d) => ({
          ruleId: d.ruleId,
          ruleIndex: Math.max(
            0,
            rules.findIndex((r) => r.id === d.ruleId),
          ),
          level: SARIF_LEVEL[d.severity],
          message: { text: d.hint ? `${d.message}. ${d.hint}` : d.message },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: rel(result.cwd, d.file) },
                region: { startLine: d.line ?? 1, startColumn: d.column ?? 1 },
              },
            },
          ],
          partialFingerprints: {
            bindwise: [
              d.ruleId,
              rel(result.cwd, d.file),
              d.env ?? "",
              d.binding ?? "",
              d.message,
            ].join("|"),
          },
        })),
      },
    ],
  };
  return JSON.stringify(sarif, null, 2);
}

const escData = (s: string) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escProp = (s: string) => escData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

export function formatGithub(result: CheckResult): string {
  const lines: string[] = [];
  for (const d of result.results.flatMap((r) => r.diagnostics)) {
    const cmd = d.severity === "error" ? "error" : d.severity === "warning" ? "warning" : "notice";
    const props = [`file=${escProp(rel(result.cwd, d.file))}`];
    if (d.line) props.push(`line=${d.line}`, `col=${d.column ?? 1}`);
    props.push(`title=${escProp(`${d.ruleId} ${d.ruleName}`)}`);
    lines.push(
      `::${cmd} ${props.join(",")}::${escData(d.hint ? `${d.message}\n${d.hint}` : d.message)}`,
    );
  }
  lines.push(
    `bindwise: ${plural(result.errorCount, "error")}, ${plural(result.warningCount, "warning")}, ${plural(result.infoCount, "info")} in ${plural(result.results.length, "config")}`,
  );
  return lines.join("\n");
}

const mdCell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

export function formatMarkdown(result: CheckResult): string {
  const all: Diagnostic[] = result.results.flatMap((r) => r.diagnostics);
  const head = `### Bindwise\n\n`;
  if (!all.length)
    return `${head}✅ ${plural(result.results.length, "config")} checked, no problems found.\n`;
  const icon = { error: "🔴", warning: "🟡", info: "🔵" };
  const rows = all.map((d) => {
    const loc = `\`${rel(result.cwd, d.file)}${d.line ? `:${d.line}` : ""}\``;
    return `| ${icon[d.severity]} ${d.severity} | ${mdCell(d.message)} | ${loc} | [${d.ruleId}](${d.docs}) |`;
  });
  return [
    head,
    `**${plural(result.errorCount, "error")}**, ${plural(result.warningCount, "warning")}, ${plural(result.infoCount, "info")} in ${plural(result.results.length, "config")}.`,
    "",
    "| Severity | Problem | Where | Rule |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
}
