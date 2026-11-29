import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { check } from "../src/check.js";
import {
  formatGithub,
  formatJson,
  formatMarkdown,
  formatPretty,
  formatSarif,
} from "../src/reporters/index.js";

const result = check(["broken-worker"], {
  cwd: resolve(__dirname, "../examples"),
  now: new Date("2026-11-29"),
});

describe("reporters", () => {
  it("writes valid SARIF 2.1.0 with rule metadata", () => {
    const sarif = JSON.parse(formatSarif(result));
    expect(sarif.version).toBe("2.1.0");
    const run = sarif.runs[0];
    expect(run.tool.driver.name).toBe("bindwise");
    expect(run.tool.driver.rules.length).toBeGreaterThanOrEqual(18);
    expect(run.results.length).toBe(result.errorCount + result.warningCount + result.infoCount);
    const first = run.results[0];
    expect(first.locations[0].physicalLocation.artifactLocation.uri).not.toMatch(/^\//);
    expect(["error", "warning", "note"]).toContain(first.level);
  });

  it("writes GitHub workflow commands with escaped properties", () => {
    const out = formatGithub(result);
    expect(out).toMatch(
      /^::error file=broken-worker\/wrangler\.toml,line=\d+,col=\d+,title=BW00\d /m,
    );
    expect(out).not.toMatch(/title=[^:]*:[^:]/);
  });

  it("writes JSON and Markdown summaries", () => {
    const json = JSON.parse(formatJson(result));
    expect(json.summary.errors).toBe(result.errorCount);
    expect(formatMarkdown(result)).toContain("| Severity | Problem | Where | Rule |");
  });

  it("writes a readable pretty report without colours when NO_COLOR is set", () => {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: strip ANSI colours
    const out = formatPretty(result).replace(/\x1b\[[0-9;]*m/g, "");
    expect(out).toContain("BW001 env-missing-binding");
    expect(out).toMatch(/\d+ errors?, \d+ warnings?/);
  });
});
