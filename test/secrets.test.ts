import { describe, expect, it } from "vitest";
import { mask, secretReason, shannonEntropy } from "../src/secrets.js";

// Built at runtime so secret scanners don't flag these obviously fake fixtures.
const fake = (...parts: string[]) => parts.join("");

describe("secretReason", () => {
  it.each([
    ["X", fake("sk_", "live_", "a1".repeat(12))],
    ["X", fake("gh", "p_", "x".repeat(36))],
    ["X", fake("xo", "xb-", "1234567890-abcdefghij")],
    ["X", fake("AK", "IA", "Z".repeat(16))],
    ["X", fake("eyJ", "hbGciOiJIUzI1NiJ9.", "eyJzdWIiOiJkZW1vIn0.", "c2lnbmF0dXJlLWRlbW8")],
    ["DATABASE_URL", "postgres://user:hunter22@db.example.com/app"],
    ["X", "q8Zr2Lk9Pw4Xn7Tb1Vy6Hm3Jc5Gd0Fs8"],
  ])("detects %s=%s", (name, value) => {
    expect(secretReason(name, value)).toBeDefined();
  });

  it.each([
    ["API_HOST", "api.example.com"],
    ["TOKEN_TTL", "3600"],
    ["API_KEY", ""],
    ["API_KEY", "<your key>"],
    ["CLIENT_SECRET", "changeme"],
    ["FEATURE_FLAGS", "beta,ai,search"],
    ["PUBLIC_URL", "https://example.com/some/long/path/with/segments/abc"],
    ["COUNT", 42],
  ])("ignores %s=%s", (name, value) => {
    expect(secretReason(name, value)).toBeUndefined();
  });
});

describe("helpers", () => {
  it("masks values without revealing them", () => {
    expect(mask("abcdefghijklmnopqrstuvwx")).toBe("abcd…(24 chars)");
    expect(mask("short")).toBe("******");
  });
  it("computes entropy", () => {
    expect(shannonEntropy("aaaa")).toBe(0);
    expect(shannonEntropy("abcd")).toBe(2);
  });
});
