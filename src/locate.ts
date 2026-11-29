import { findNodeAtLocation, parseTree } from "jsonc-parser";
import type { Location, PathSegment } from "./types.js";

function lineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) if (source.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

function offsetToLocation(starts: number[], offset: number): Location {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] ?? 0) <= offset) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo + 1, column: offset - (starts[lo] ?? 0) + 1 };
}

/** Exact locations for JSON / JSONC configs, falling back to the closest existing parent. */
export function createJsonLocator(source: string): (path: PathSegment[]) => Location | undefined {
  const tree = parseTree(source, [], { allowTrailingComma: true, disallowComments: false });
  const starts = lineStarts(source);
  return (path) => {
    if (!tree) return undefined;
    for (let len = path.length; len >= 0; len--) {
      const node = findNodeAtLocation(tree, path.slice(0, len));
      if (!node) continue;
      // Point at the property key rather than the value when possible.
      const target = node.parent?.type === "property" ? node.parent : node;
      return offsetToLocation(starts, target.offset);
    }
    return undefined;
  };
}

/** Split a TOML table header like `env."my-env".vars` into segments. */
export function splitTomlKey(key: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: string | null = null;
  for (const ch of key.trim()) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ".") {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out.filter((s) => s.length > 0);
}

interface TomlHeader {
  line: number;
  segments: string[];
  array: boolean;
}

function parseHeaders(lines: string[]): TomlHeader[] {
  const headers: TomlHeader[] = [];
  lines.forEach((text, i) => {
    const m = /^\s*(\[\[?)\s*([^\]]+?)\s*\]\]?\s*(#.*)?$/.exec(text);
    if (m?.[1] && m[2])
      headers.push({ line: i + 1, segments: splitTomlKey(m[2]), array: m[1] === "[[" });
  });
  return headers;
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((s, i) => s === b[i]);
const startsWith = (a: string[], prefix: string[]) =>
  prefix.length <= a.length && prefix.every((s, i) => s === a[i]);

function keyColumn(text: string): number {
  return text.length - text.trimStart().length + 1;
}

/**
 * Best-effort locations for TOML configs. TOML parsers don't keep positions, so this
 * walks table headers and key lines. It handles the shapes Wrangler configs use in practice:
 * `[env.x]`, `[[env.x.kv_namespaces]]`, `[env.x.vars]` and plain `key = value` lines.
 */
export function createTomlLocator(source: string): (path: PathSegment[]) => Location | undefined {
  const lines = source.split(/\r?\n/);
  const headers = parseHeaders(lines);

  const findKeyLine = (from: number, to: number, key: string): Location | undefined => {
    const re = new RegExp(`^\\s*["']?${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']?\\s*=`);
    for (let i = from; i < to; i++) {
      const text = lines[i] ?? "";
      if (re.test(text)) return { line: i + 1, column: keyColumn(text) };
    }
    return undefined;
  };

  const sectionEnd = (headerLine: number) => {
    const next = headers.find((h) => h.line > headerLine);
    return next ? next.line - 1 : lines.length;
  };

  const tryPath = (path: PathSegment[]): Location | undefined => {
    const last = path[path.length - 1];
    if (typeof last === "number") {
      const table = path.slice(0, -1).map(String);
      const matches = headers.filter((h) => h.array && same(h.segments, table));
      const h = matches[last];
      if (h) return { line: h.line, column: 1 };
      return undefined;
    }
    const segs = path.map(String);
    const exact = headers.find((h) => !h.array && same(h.segments, segs));
    if (exact) return { line: exact.line, column: 1 };
    // `key = value` inside the parent table (or at the top before any header).
    if (segs.length >= 1) {
      const parent = segs.slice(0, -1);
      const key = segs[segs.length - 1] ?? "";
      if (parent.length === 0) {
        const end = headers[0] ? headers[0].line - 1 : lines.length;
        const hit = findKeyLine(0, end, key);
        if (hit) return hit;
      } else {
        for (const h of headers.filter((x) => same(x.segments, parent))) {
          const hit = findKeyLine(h.line, sectionEnd(h.line), key);
          if (hit) return hit;
        }
        // Dotted key form: `[env.x]` then `vars.FOO = ...` or `kv_namespaces = [...]`.
        for (let cut = parent.length - 1; cut >= 1; cut--) {
          const table = parent.slice(0, cut);
          const dotted = [...parent.slice(cut), key].join(".");
          for (const h of headers.filter((x) => same(x.segments, table))) {
            const hit = findKeyLine(h.line, sectionEnd(h.line), dotted);
            if (hit) return hit;
          }
        }
      }
    }
    // Any header nested under this path, e.g. `[env.production.vars]` for `env.production`.
    const nested = headers.find((h) => startsWith(h.segments, segs));
    if (nested) return { line: nested.line, column: 1 };
    return undefined;
  };

  return (path) => {
    for (let len = path.length; len >= 1; len--) {
      const hit = tryPath(path.slice(0, len));
      if (hit) return hit;
    }
    return undefined;
  };
}
