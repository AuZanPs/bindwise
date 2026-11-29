import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { check, discoverConfigs } from "../src/check.js";
import { matchesGitignore } from "../src/gitignore.js";
import { normalizeOptions } from "../src/options.js";

const examples = resolve(__dirname, "../examples");
const NOW = new Date("2026-11-29T00:00:00Z");

function tmp(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "bindwise-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

describe("check()", () => {
  it("finds every config and skips node_modules", () => {
    const dir = tmp({
      "apps/a/wrangler.toml": 'name = "a"\ncompatibility_date = "2026-11-01"\n',
      "apps/b/wrangler.jsonc": '{ "name": "b", "compatibility_date": "2026-11-01" }',
      "node_modules/x/wrangler.toml": 'name = "x"',
    });
    expect(discoverConfigs(["."], dir).map((f) => f.slice(dir.length + 1))).toEqual([
      "apps/a/wrangler.toml",
      "apps/b/wrangler.jsonc",
    ]);
  });

  it("lints the bundled examples", () => {
    const r = check(["."], { cwd: examples, now: NOW });
    expect(r.results).toHaveLength(2);
    const clean = r.results.find((x) => x.file.endsWith("wrangler.jsonc"));
    expect(clean?.diagnostics).toEqual([]);
    const broken = r.results.find((x) => x.file.endsWith("wrangler.toml"));
    const found = new Set(broken?.diagnostics.map((d) => d.ruleId));
    for (const id of [
      "BW001",
      "BW002",
      "BW003",
      "BW004",
      "BW005",
      "BW007",
      "BW008",
      "BW009",
      "BW011",
      "BW013",
    ]) {
      expect(found).toContain(id);
    }
    expect(r.errorCount).toBeGreaterThan(5);
  });

  it("filters by environment and applies suppressions", () => {
    const all = check(["."], { cwd: examples, now: NOW });
    const prodOnly = check(["."], { cwd: examples, now: NOW, envs: ["production"] });
    expect(prodOnly.errorCount).toBeLessThan(all.errorCount);
    const suppressed = check(["."], {
      cwd: examples,
      now: NOW,
      options: normalizeOptions("bindwise.json", {
        suppress: [{ rule: "env-missing-binding", env: "production" }],
      }),
    });
    const ids = suppressed.results
      .flatMap((x) => x.diagnostics)
      .filter((d) => d.ruleId === "BW001");
    expect(ids.every((d) => d.env !== "production")).toBe(true);
  });

  it("reports parse errors as BW000 instead of throwing", () => {
    const dir = tmp({ "wrangler.toml": 'name = "a"\n[[[bad' });
    const r = check(["."], { cwd: dir });
    expect(r.results[0]?.parseError).toBeDefined();
    expect(r.results[0]?.diagnostics[0]?.ruleId).toBe("BW000");
  });

  it("flags sibling config files once, on the file Wrangler uses", () => {
    const dir = tmp({
      "wrangler.toml": 'name = "a"\ncompatibility_date = "2026-11-01"\n',
      "wrangler.jsonc": '{ "name": "a", "compatibility_date": "2026-11-01" }',
    });
    const r = check(["."], { cwd: dir, now: NOW });
    const hits = r.results.flatMap((x) =>
      x.diagnostics.filter((d) => d.ruleId === "BW016").map(() => x.file),
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatch(/wrangler\.jsonc$/);
  });

  it("flags .dev.vars that git would commit", () => {
    const dir = tmp({
      "wrangler.toml": 'name = "a"\ncompatibility_date = "2026-11-01"\n',
      ".dev.vars": "TOKEN=abc\n",
    });
    expect(
      check(["."], { cwd: dir, now: NOW }).results[0]?.diagnostics.map((d) => d.ruleId),
    ).toContain("BW017");
    writeFileSync(join(dir, ".gitignore"), ".dev.vars*\n");
    expect(
      check(["."], { cwd: dir, now: NOW }).results[0]?.diagnostics.map((d) => d.ruleId),
    ).not.toContain("BW017");
  });
});

describe("matchesGitignore", () => {
  it("handles globs, anchors and negation", () => {
    expect(matchesGitignore([".dev.vars*"], "apps/api/.dev.vars")).toBe(true);
    expect(matchesGitignore(["/apps/*/.env"], "apps/api/.env")).toBe(true);
    expect(matchesGitignore([".env*", "!.env.example"], ".env.example")).toBe(false);
    expect(matchesGitignore(["**/secrets/"], "a/b/secrets")).toBe(true);
    expect(matchesGitignore(["# comment", "dist"], ".dev.vars")).toBe(false);
  });
});

describe("normalizeOptions", () => {
  it("validates input", () => {
    expect(() => normalizeOptions("f", { rules: { BW001: "loud" } })).toThrow(/invalid severity/);
    expect(() => normalizeOptions("f", { nope: true })).toThrow(/unknown option/);
    expect(() => normalizeOptions("f", { compatibilityMaxAgeDays: 0 })).toThrow();
    expect(normalizeOptions("f", { productionEnvs: ["live"] }).productionEnvs).toEqual(["live"]);
  });
});
