import { describe, expect, it } from "vitest";
import { ConfigParseError, parseConfigSource } from "../src/load.js";
import { createTomlLocator, splitTomlKey } from "../src/locate.js";
import { buildMatrix } from "../src/matrix.js";

const TOML = `name = "api"
compatibility_date = "2026-11-01"

[vars]
API_HOST = "example.com"

[[kv_namespaces]]
binding = "CACHE"
id = "aaa"

[[durable_objects.bindings]]
name = "ROOMS"
class_name = "Room"

[ai]
binding = "AI"

[env.production]
[env.production.vars]
API_HOST = "prod.example.com"

[[env.production.kv_namespaces]]
binding = "CACHE"
id = "bbb"
remote = true
`;

describe("parseConfigSource", () => {
  it("extracts top-level and environment bindings from TOML", () => {
    const c = parseConfigSource("/r/wrangler.toml", TOML);
    expect(c.format).toBe("toml");
    expect(c.top.bindings.map((b) => `${b.kind}:${b.name}`)).toEqual([
      "var:API_HOST",
      "kv:CACHE",
      "durable_object:ROOMS",
      "ai:AI",
    ]);
    expect(c.envs.map((e) => e.name)).toEqual(["production"]);
    const kv = c.envs[0]?.bindings.find((b) => b.kind === "kv");
    expect(kv?.resource).toBe("bbb");
    expect(kv?.remote).toBe(true);
  });

  it("parses JSONC with comments and trailing commas", () => {
    const c = parseConfigSource(
      "/r/wrangler.jsonc",
      `{
        // comment
        "name": "api",
        "d1_databases": [{ "binding": "DB", "database_id": "x", }],
      }`,
    );
    expect(c.format).toBe("jsonc");
    expect(c.top.bindings[0]).toMatchObject({ kind: "d1", name: "DB", resource: "x" });
    expect(c.locate(["d1_databases", 0])).toEqual({ line: 4, column: 26 });
  });

  it("reports parse errors with a position", () => {
    expect(() => parseConfigSource("/r/wrangler.jsonc", `{ "name": }`)).toThrow(ConfigParseError);
    try {
      parseConfigSource("/r/wrangler.toml", `name = "a"\nthis is not toml`);
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigParseError);
      expect((err as ConfigParseError).line).toBe(2);
    }
  });

  it("rejects non-object configs", () => {
    expect(() => parseConfigSource("/r/wrangler.json", "[]")).toThrow(/object/);
  });
});

describe("TOML locator", () => {
  const locate = createTomlLocator(TOML);
  it("finds array-of-table entries by index", () => {
    expect(locate(["kv_namespaces", 0])?.line).toBe(7);
    expect(locate(["env", "production", "kv_namespaces", 0])?.line).toBe(22);
  });
  it("finds keys inside tables and at the top level", () => {
    expect(locate(["vars", "API_HOST"])?.line).toBe(5);
    expect(locate(["compatibility_date"])?.line).toBe(2);
    expect(locate(["env", "production", "vars", "API_HOST"])?.line).toBe(20);
  });
  it("falls back to the closest header", () => {
    expect(locate(["env", "production"])?.line).toBe(18);
    expect(locate(["env", "production", "vars", "MISSING"])?.line).toBe(19);
  });
  it("splits quoted table keys", () => {
    expect(splitTomlKey(`env."my.env".vars`)).toEqual(["env", "my.env", "vars"]);
  });
});

describe("buildMatrix", () => {
  it("marks missing cells and inherited assets", () => {
    const c = parseConfigSource(
      "/r/wrangler.toml",
      `name = "a"\nassets = { directory = "./public", binding = "ASSETS" }\n[[kv_namespaces]]\nbinding = "KV"\nid = "1"\n[env.staging]\n`,
    );
    const m = buildMatrix(c);
    expect(m.envs).toEqual(["top-level", "staging"]);
    const kv = m.rows.find((r) => r.name === "KV");
    expect(kv?.cells.staging?.state).toBe("missing");
    const assets = m.rows.find((r) => r.name === "ASSETS");
    expect(assets?.cells.staging?.state).toBe("present");
  });
});
