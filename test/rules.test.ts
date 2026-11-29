import { describe, expect, it } from "vitest";
import { findRule, RULES } from "../src/rules/index.js";
import { BASE, ids, lintJsonc, lintToml, only } from "./helpers.js";

describe("rule registry", () => {
  it("has unique ids and names", () => {
    expect(new Set(RULES.map((r) => r.id)).size).toBe(RULES.length);
    expect(new Set(RULES.map((r) => r.name)).size).toBe(RULES.length);
    expect(findRule("bw001")?.name).toBe("env-missing-binding");
    expect(findRule("secret-in-vars")?.id).toBe("BW007");
  });
});

describe("BW001 env-missing-binding", () => {
  it("flags top-level bindings missing from an environment", () => {
    const d = only(
      lintToml(`${BASE}
[[kv_namespaces]]
binding = "CACHE"
id = "a"
[env.production]
workers_dev = false
`),
      "BW001",
    );
    expect(d).toHaveLength(1);
    expect(d[0]?.message).toContain(`env.production is missing KV namespace "CACHE"`);
    expect(d[0]?.line).toBe(8);
  });

  it("flags production missing a binding that staging has, even with an empty top level", () => {
    const d = only(
      lintToml(`${BASE}
[env.staging]
[[env.staging.r2_buckets]]
binding = "FILES"
bucket_name = "files-staging"
[env.production]
`),
      "BW001",
    );
    expect(d.map((x) => x.env)).toEqual(["production"]);
  });

  it("does not flag staging for production-only bindings", () => {
    const d = lintToml(`${BASE}
[env.staging]
[env.production]
[[env.production.r2_buckets]]
binding = "FILES"
bucket_name = "files"
`);
    expect(only(d, "BW001")).toHaveLength(0);
  });

  it("ignores assets, which environments inherit", () => {
    const d = lintToml(`${BASE}
assets = { directory = "./public", binding = "ASSETS" }
[env.production]
`);
    expect(only(d, "BW001")).toHaveLength(0);
  });
});

describe("BW002 env-missing-var", () => {
  it("flags each var missing in an environment", () => {
    const d = only(
      lintToml(`${BASE}
[vars]
A = "1"
B = "2"
[env.staging.vars]
A = "x"
`),
      "BW002",
    );
    expect(d.map((x) => x.binding)).toEqual(["B"]);
  });
});

describe("BW003 service-env-target", () => {
  const toml = (target: string, extra = "") => `${BASE}
[[services]]
binding = "AUTH"
service = "auth"
[env.staging]
[[env.staging.services]]
binding = "AUTH"
service = "${target}"
${extra}`;
  it("flags a service copied from the top level", () => {
    expect(only(lintToml(toml("auth")), "BW003")).toHaveLength(1);
  });
  it("accepts <name>-<env> and explicit environment", () => {
    expect(only(lintToml(toml("auth-staging")), "BW003")).toHaveLength(0);
    expect(only(lintToml(toml("auth", 'environment = "staging"')), "BW003")).toHaveLength(0);
  });
});

describe("BW004 shared-resource", () => {
  it("flags non-production envs sharing a D1 database with production", () => {
    const d = only(
      lintToml(`${BASE}
[[d1_databases]]
binding = "DB"
database_id = "same"
[[env.production.d1_databases]]
binding = "DB"
database_id = "same"
`),
      "BW004",
    );
    expect(d).toHaveLength(1);
    expect(d[0]?.env).toBeNull();
  });
  it("respects productionEnvs", () => {
    const toml = `${BASE}
[[kv_namespaces]]
binding = "K"
id = "x"
[[env.live.kv_namespaces]]
binding = "K"
id = "x"
`;
    expect(only(lintToml(toml), "BW004")).toHaveLength(1);
    expect(only(lintToml(toml, { options: { productionEnvs: ["prod"] } }), "BW004")).toHaveLength(
      0,
    );
  });
});

describe("BW005 missing-resource-id", () => {
  it("flags KV, D1 and R2 without ids", () => {
    const d = only(
      lintToml(`${BASE}
[[kv_namespaces]]
binding = "K"
[[d1_databases]]
binding = "DB"
database_name = "x"
[[r2_buckets]]
binding = "R"
`),
      "BW005",
    );
    expect(d.map((x) => x.binding)).toEqual(["K", "DB", "R"]);
  });
});

describe("BW006 remote-binding", () => {
  it("warns for remote bindings and escalates when they hit production", () => {
    const d = only(
      lintToml(`${BASE}
[[kv_namespaces]]
binding = "K"
id = "prod-id"
remote = true
[[r2_buckets]]
binding = "R"
bucket_name = "dev-bucket"
remote = true
[[env.production.kv_namespaces]]
binding = "K"
id = "prod-id"
[[env.production.r2_buckets]]
binding = "R"
bucket_name = "prod-bucket"
`),
      "BW006",
    );
    expect(d.find((x) => x.binding === "K")?.severity).toBe("error");
    expect(d.find((x) => x.binding === "R")?.severity).toBe("warning");
  });
});

describe("BW007 secret-in-vars", () => {
  it("flags secrets by value and name and masks them", () => {
    const d = only(
      lintToml(`${BASE}
[vars]
STRIPE = "${"sk_" + "live_"}abcdefghijklmnopqrstuvwx"
GITHUB_TOKEN = "some-long-value-here"
TOKEN_TTL = "3600"
PUBLIC_URL = "https://example.com/a/very/long/path/that/is/fine"
SESSION_SECRET = "changeme"
`),
      "BW007",
    );
    expect(d.map((x) => x.binding)).toEqual(["STRIPE", "GITHUB_TOKEN"]);
    expect(d[0]?.message).not.toContain("abcdefghijkl");
  });
});

describe("BW008 compatibility-date", () => {
  it("flags missing, future and stale dates", () => {
    expect(only(lintToml(`name = "a"`), "BW008")[0]?.severity).toBe("error");
    expect(
      only(lintToml(`name = "a"\ncompatibility_date = "2027-06-01"`), "BW008")[0]?.message,
    ).toContain("future");
    expect(
      only(lintToml(`name = "a"\ncompatibility_date = "2023-01-01"`), "BW008")[0]?.severity,
    ).toBe("warning");
    expect(only(lintToml(`name = "a"\ncompatibility_date = "2026-10-01"`), "BW008")).toHaveLength(
      0,
    );
  });
  it("supports TOML date literals and a custom max age", () => {
    expect(only(lintToml(`name = "a"\ncompatibility_date = 2026-01-01`), "BW008")).toHaveLength(0);
    expect(
      only(
        lintToml(`name = "a"\ncompatibility_date = 2026-01-01`, {
          options: { compatibilityMaxAgeDays: 90 },
        }),
        "BW008",
      ),
    ).toHaveLength(1);
  });
});

describe("BW009 do-missing-migration", () => {
  it("flags local classes without a migration", () => {
    const toml = (migration: string) => `${BASE}
[[durable_objects.bindings]]
name = "ROOMS"
class_name = "Room"
[[durable_objects.bindings]]
name = "REMOTE"
class_name = "Other"
script_name = "other-worker"
${migration}`;
    expect(only(lintToml(toml("")), "BW009").map((x) => x.binding)).toEqual(["ROOMS"]);
    expect(
      only(lintToml(toml(`[[migrations]]\ntag = "v1"\nnew_sqlite_classes = ["Room"]`)), "BW009"),
    ).toHaveLength(0);
    expect(
      only(
        lintToml(
          toml(`[[migrations]]\ntag = "v2"\nrenamed_classes = [{ from = "Old", to = "Room" }]`),
        ),
        "BW009",
      ),
    ).toHaveLength(0);
  });
});

describe("BW010 duplicate-binding", () => {
  it("flags the same name across binding kinds", () => {
    const d = only(
      lintToml(`${BASE}
[vars]
DB = "x"
[[d1_databases]]
binding = "DB"
database_id = "1"
`),
      "BW010",
    );
    expect(d).toHaveLength(1);
  });
});

describe("source checks (BW011, BW012, BW013)", () => {
  const toml = `${BASE}
[vars]
API_HOST = "x"
[[kv_namespaces]]
binding = "CACHE"
id = "1"
[[r2_buckets]]
binding = "FILES"
bucket_name = "f"
`;
  const code = `
import { createHash } from "node:crypto";
export default {
  async fetch(req, env) {
    const { API_HOST } = env;
    // env.COMMENTED is not a usage
    await env.CACHE.get("k");
    await env.MISSING.send();
    const secret = env.STRIPE_SECRET;
    return new Response(process.env.NODE_ENV + import.meta.env.MODE + API_HOST);
  },
};`;

  it("reports undeclared bindings but not known secrets or process.env", () => {
    const d = only(lintToml(toml, { code, secrets: ["STRIPE_SECRET"] }), "BW011");
    expect(d.map((x) => x.binding)).toEqual(["MISSING"]);
    expect(d[0]?.file).toBe("/repo/src/index.ts");
    expect(d[0]?.line).toBe(8);
  });

  it("reports unused bindings", () => {
    expect(only(lintToml(toml, { code }), "BW012").map((x) => x.binding)).toEqual(["FILES"]);
  });

  it("reports node imports without nodejs_compat", () => {
    expect(only(lintToml(toml, { code }), "BW013")).toHaveLength(1);
    const withFlag = toml.replace(BASE, `${BASE}compatibility_flags = ["nodejs_compat"]\n`);
    expect(only(lintToml(withFlag, { code }), "BW013")).toHaveLength(0);
  });

  it("skips source rules when there is no source", () => {
    const d = lintToml(toml);
    expect(ids(d)).not.toContain("BW011");
    expect(ids(d)).not.toContain("BW012");
  });
});

describe("BW014 assets-partial-override", () => {
  it("flags dropped fields", () => {
    const d = lintJsonc(`{
      "name": "a", "compatibility_date": "2026-11-01",
      "assets": { "directory": "./dist", "binding": "ASSETS", "not_found_handling": "single-page-application" },
      "env": { "staging": { "assets": { "directory": "./dist" } } }
    }`);
    expect(only(d, "BW014")[0]?.message).toContain(`"binding", "not_found_handling"`);
  });
});

describe("BW015 workers-dev-production", () => {
  it("flags production routes with workers_dev left on", () => {
    const base = `${BASE}[env.production]\nroutes = [{ pattern = "a.com", custom_domain = true }]\n`;
    expect(only(lintToml(base), "BW015")).toHaveLength(1);
    expect(only(lintToml(`${base}workers_dev = false\n`), "BW015")).toHaveLength(0);
  });
});

describe("BW018 secrets-required", () => {
  it("checks .dev.vars.example and vars overlap", () => {
    const toml = `${BASE}
secrets = { required = ["A", "B"] }
[vars]
B = "oops"
`;
    const d = only(lintToml(toml, { example: ["C"] }), "BW018");
    expect(d.map((x) => [x.binding, x.severity])).toEqual([
      ["A", "warning"],
      ["B", "error"],
    ]);
  });
});

describe("severity configuration", () => {
  it("turns rules off by id or name and changes severity", () => {
    const toml = `${BASE}[[kv_namespaces]]\nbinding = "K"\n[env.staging]\n`;
    expect(ids(lintToml(toml))).toEqual(expect.arrayContaining(["BW001", "BW005"]));
    const d = lintToml(toml, {
      options: { rules: { BW001: "off", "missing-resource-id": "error" } },
    });
    expect(ids(d)).not.toContain("BW001");
    expect(only(d, "BW005").every((x) => x.severity === "error")).toBe(true);
  });
});
