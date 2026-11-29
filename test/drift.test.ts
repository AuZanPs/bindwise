import { describe, expect, it, vi } from "vitest";
import {
  CloudflareApiError,
  diffDeployment,
  fetchDeployedSettings,
  scriptNameFor,
} from "../src/drift.js";
import { parseConfigSource } from "../src/load.js";

const config = parseConfigSource(
  "/r/wrangler.toml",
  `name = "api"
compatibility_date = "2026-11-01"
[env.production]
secrets = { required = ["STRIPE_KEY"] }
[env.production.vars]
API_HOST = "prod.example.com"
[[env.production.kv_namespaces]]
binding = "CACHE"
id = "kv-prod"
[[env.production.d1_databases]]
binding = "DB"
database_id = "d1-prod"
[[env.production.services]]
binding = "AUTH"
service = "auth-production"
`,
);
const prod = config.envs[0];
if (!prod) throw new Error("fixture");

describe("scriptNameFor", () => {
  it("appends the environment name", () => {
    expect(scriptNameFor(config, prod)).toBe("api-production");
    expect(scriptNameFor(config, config.top)).toBe("api");
  });
});

describe("diffDeployment", () => {
  it("reports no drift when everything matches", () => {
    const r = diffDeployment(config, prod, {
      compatibility_date: "2026-11-01",
      bindings: [
        { name: "API_HOST", type: "plain_text", text: "prod.example.com" },
        { name: "CACHE", type: "kv_namespace", namespace_id: "kv-prod" },
        { name: "DB", type: "d1", id: "d1-prod" },
        { name: "AUTH", type: "service", service: "auth-production" },
        { name: "STRIPE_KEY", type: "secret_text" },
      ],
    });
    expect(r.items).toEqual([]);
  });

  it("reports every kind of drift", () => {
    const r = diffDeployment(config, prod, {
      compatibility_date: "2025-01-01",
      bindings: [
        { name: "API_HOST", type: "plain_text", text: "edited-in-dashboard.example.com" },
        { name: "CACHE", type: "kv_namespace", namespace_id: "kv-other" },
        { name: "DB", type: "r2_bucket", bucket_name: "x" },
        { name: "LEGACY", type: "kv_namespace", namespace_id: "old" },
        { name: "OLD_SECRET", type: "secret_text" },
      ],
    });
    expect([...new Set(r.items.map((i) => i.kind))].sort()).toEqual(
      [
        "compatibility-date",
        "kind-mismatch",
        "missing-in-deployment",
        "only-in-deployment",
        "resource-mismatch",
        "secret-missing",
        "secret-untracked",
        "value-mismatch",
      ].sort(),
    );
    expect(r.items).toHaveLength(8);
    expect(r.items.filter((i) => i.binding === "DB")).toHaveLength(1);
  });
});

describe("fetchDeployedSettings", () => {
  it("calls the settings endpoint with a bearer token and strips secret values", async () => {
    const f = vi.fn(async () =>
      Response.json({
        success: true,
        result: { bindings: [{ name: "S", type: "secret_text", text: "leak" }] },
      }),
    );
    const res = await fetchDeployedSettings({
      accountId: "acc",
      apiToken: "tok",
      script: "api-production",
      fetch: f,
    });
    expect(f).toHaveBeenCalledWith(
      "https://api.cloudflare.com/client/v4/accounts/acc/workers/scripts/api-production/settings",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer tok" }),
      }),
    );
    expect(res.bindings?.[0]).not.toHaveProperty("text");
  });

  it("turns API errors into readable messages", async () => {
    const f = vi.fn(async () =>
      Response.json(
        { success: false, errors: [{ message: "workers.api.error.script_not_found" }] },
        { status: 404 },
      ),
    );
    await expect(
      fetchDeployedSettings({ accountId: "a", apiToken: "t", script: "nope", fetch: f }),
    ).rejects.toThrow(CloudflareApiError);
    await expect(
      fetchDeployedSettings({ accountId: "a", apiToken: "t", script: "nope", fetch: f }),
    ).rejects.toThrow(/--script/);
  });
});
