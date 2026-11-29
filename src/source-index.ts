export interface SourceFile {
  file: string;
  text: string;
}

export interface SourceIndex {
  files: SourceFile[];
  /** Binding names read off an env object, with the first place each was seen. */
  usages: Map<string, { file: string; line: number }>;
  /** True if any file imports Node built-ins. */
  nodeImport?: { file: string; line: number; module: string } | undefined;
  /** Every identifier-like token, used for the loose "is it used anywhere" check. */
  tokens: Set<string>;
}

const NODE_BUILTINS = [
  "assert",
  "async_hooks",
  "buffer",
  "child_process",
  "crypto",
  "diagnostics_channel",
  "dns",
  "events",
  "fs",
  "http",
  "https",
  "net",
  "os",
  "path",
  "process",
  "querystring",
  "readline",
  "stream",
  "string_decoder",
  "timers",
  "tls",
  "url",
  "util",
  "zlib",
];

const NODE_IMPORT_RE = new RegExp(
  String.raw`(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["'](node:[\w/]+|(?:${NODE_BUILTINS.join("|")})(?:/[\w/]+)?)["']`,
  "g",
);

// env.X, env?.X, c.env.X, this.env.X, env["X"]; but not process.env.X or import.meta.env.X
const MEMBER_RE =
  /(?<![\w$.])(?:(?:c|ctx|context|this|event)\??\.)?env\??(?:\.([A-Za-z_$][\w$]*)|\[\s*["'`]([A-Za-z_$][\w$]*)["'`]\s*\])/g;
// const { DB, CACHE: cache } = env  /  = c.env  /  = this.env
const DESTRUCTURE_RE = /\{([^{}]*)\}\s*=\s*(?:(?:c|ctx|context|this|event)\??\.)?env\b(?!\s*\.)/g;

const IGNORED_MEMBERS = new Set(["toString", "valueOf", "hasOwnProperty", "constructor"]);

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function stripComments(text: string): string {
  // Keep newlines so line numbers stay correct.
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, p1: string) => p1 + " ".repeat(m.length - p1.length));
}

export function indexSources(files: SourceFile[]): SourceIndex {
  const usages = new Map<string, { file: string; line: number }>();
  const tokens = new Set<string>();
  let nodeImport: SourceIndex["nodeImport"];

  for (const { file, text: original } of files) {
    const text = stripComments(original);
    for (const m of text.matchAll(/[A-Za-z_$][\w$]*/g)) tokens.add(m[0]);
    for (const m of text.matchAll(MEMBER_RE)) {
      const name = m[1] ?? m[2];
      if (!name || IGNORED_MEMBERS.has(name)) continue;
      if (!usages.has(name)) usages.set(name, { file, line: lineOf(text, m.index ?? 0) });
    }
    for (const m of text.matchAll(DESTRUCTURE_RE)) {
      const body = m[1] ?? "";
      for (const part of body.split(",")) {
        const name = part
          .split(/[:=]/)[0]
          ?.trim()
          .replace(/^\.\.\./, "");
        if (!name || !/^[A-Za-z_$][\w$]*$/.test(name) || part.trim().startsWith("...")) continue;
        if (!usages.has(name)) usages.set(name, { file, line: lineOf(text, m.index ?? 0) });
      }
    }
    if (!nodeImport) {
      NODE_IMPORT_RE.lastIndex = 0;
      const m = NODE_IMPORT_RE.exec(text);
      if (m?.[1]) nodeImport = { file, line: lineOf(text, m.index), module: m[1] };
    }
  }
  return { files, usages, nodeImport, tokens };
}

export function parseDotenvKeys(text: string): string[] {
  const keys: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*=/.exec(line);
    if (m?.[1]) keys.push(m[1]);
  }
  return keys;
}
