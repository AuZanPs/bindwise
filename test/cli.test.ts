import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const bin = resolve(__dirname, "../dist/cli.js");
const examples = resolve(__dirname, "../examples");
const run = (args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [bin, ...args], {
    cwd: examples,
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1", GITHUB_ACTIONS: "", ...env },
  });

describe.skipIf(!existsSync(bin))("cli (built)", () => {
  it("exits 1 on errors and 0 on a clean config", () => {
    expect(run(["check", "broken-worker"]).status).toBe(1);
    const clean = run(["check", "clean-worker"]);
    expect(clean.status).toBe(0);
    expect(clean.stdout).toContain("no problems found");
  });

  it("exits 2 on usage errors", () => {
    const r = run(["check", "--format", "xml"]);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("Unknown format");
    expect(run(["frobnicate"]).status).toBe(2);
  });

  it("enforces --max-warnings", () => {
    expect(run(["check", "clean-worker", "--max-warnings", "0"]).status).toBe(0);
  });

  it("picks the github format inside GitHub Actions", () => {
    expect(run(["check", "broken-worker"], { GITHUB_ACTIONS: "true" }).stdout).toMatch(
      /^::error /m,
    );
  });

  it("prints the matrix and the rules", () => {
    expect(run(["matrix", "broken-worker"]).stdout).toMatch(/CACHE\s+kv/);
    expect(run(["rules"]).stdout).toContain("18 rules");
    expect(run(["rules", "BW003"]).stdout).toContain("service-env-target");
  });

  it("asks for credentials before running drift", () => {
    const r = run(["drift", "clean-worker", "--env", "production"], {
      CLOUDFLARE_API_TOKEN: "",
      CLOUDFLARE_ACCOUNT_ID: "",
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("CLOUDFLARE_API_TOKEN");
  });
});
