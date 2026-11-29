import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { globSync } from "tinyglobby";
import { lintParsed } from "./engine.js";
import { loadConfig } from "./fs-load.js";
import { isGitIgnored } from "./gitignore.js";
import { CONFIG_FILENAMES, ConfigParseError } from "./load.js";
import { DEFAULT_OPTIONS } from "./options.js";
import { findRule } from "./rules/index.js";
import {
  indexSources,
  knownSecretNames,
  parseDotenvKeys,
  readSources,
  type SourceIndex,
} from "./source.js";
import type {
  BindwiseOptions,
  CheckResult,
  Diagnostic,
  FileResult,
  WranglerConfig,
} from "./types.js";

export interface CheckOptions {
  cwd?: string;
  options?: Partial<BindwiseOptions>;
  /** Only keep diagnostics for these environments (`top-level` selects the default env). */
  envs?: string[];
  source?: boolean;
  now?: Date;
}

const IGNORED_DIRS = [
  "**/node_modules/**",
  "**/.wrangler/**",
  "**/dist/**",
  "**/.git/**",
  "**/.output/**",
];

/** Find every Wrangler config under the given paths. Files are returned as absolute paths. */
export function discoverConfigs(paths: string[], cwd: string, ignore: string[] = []): string[] {
  const out = new Set<string>();
  for (const p of paths.length ? paths : ["."]) {
    const abs = resolve(cwd, p);
    if (!existsSync(abs)) throw new Error(`Path not found: ${p}`);
    if (statSync(abs).isFile()) {
      out.add(abs);
      continue;
    }
    const found = globSync(
      CONFIG_FILENAMES.map((n) => `**/${n}`),
      { cwd: abs, absolute: true, ignore: [...IGNORED_DIRS, ...ignore], dot: false },
    );
    for (const f of found) out.add(resolve(f));
  }
  return [...out].sort();
}

const LOCAL_SECRET_FILE = /^\.(dev\.vars|env)(\..+)?$/;

function localSecretFiles(dir: string): Array<{ file: string; ignored: boolean }> {
  let entries: string[] = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  return entries
    .filter((n) => LOCAL_SECRET_FILE.test(n) && !/\.(example|sample|template)$/.test(n))
    .map((n) => join(dir, n))
    .map((file) => ({ file, ignored: isGitIgnored(file) }));
}

function devVarsExample(dir: string): Set<string> | null {
  const file = join(dir, ".dev.vars.example");
  return existsSync(file) ? new Set(parseDotenvKeys(readFileSync(file, "utf8"))) : null;
}

/** Lint one config with everything Bindwise can learn from disk around it. */
export function lintConfig(
  config: WranglerConfig,
  options: BindwiseOptions,
  extra: { siblings?: string[]; source?: boolean; now?: Date } = {},
): Diagnostic[] {
  let sources: SourceIndex | null = null;
  if (extra.source !== false) {
    const files = readSources(config.dir, options.sourceGlobs);
    if (files.length) sources = indexSources(files);
  }
  return lintParsed(config, options, {
    sources,
    localSecrets: knownSecretNames(config.dir),
    localFiles: localSecretFiles(config.dir),
    devVarsExample: devVarsExample(config.dir),
    siblings: extra.siblings ?? [],
    now: extra.now,
  });
}

function suppressed(d: Diagnostic, options: BindwiseOptions, cwd: string): boolean {
  return options.suppress.some((s) => {
    if (s.rule) {
      const rule = findRule(s.rule);
      if (!rule || rule.id !== d.ruleId) return false;
    }
    if (s.env !== undefined && (d.env ?? "top-level") !== s.env.replace(/^env\./, "")) return false;
    if (s.binding !== undefined && d.binding !== s.binding) return false;
    if (s.file !== undefined && relative(cwd, d.file).split(sep).join("/") !== s.file) return false;
    return true;
  });
}

export function check(paths: string[] = ["."], opts: CheckOptions = {}): CheckResult {
  const cwd = resolve(opts.cwd ?? process.cwd());
  const options: BindwiseOptions = { ...DEFAULT_OPTIONS, ...opts.options } as BindwiseOptions;
  const files = discoverConfigs(paths, cwd, options.ignore);
  const byDir = new Map<string, string[]>();
  for (const f of files) byDir.set(dirname(f), [...(byDir.get(dirname(f)) ?? []), f]);

  const results: FileResult[] = [];
  for (const file of files) {
    try {
      const config = loadConfig(file);
      const siblings = (byDir.get(dirname(file)) ?? []).filter((f) => f !== file);
      // Report the sibling problem once per directory, on the file Wrangler actually uses.
      const primary = CONFIG_FILENAMES.map((n) =>
        (byDir.get(dirname(file)) ?? []).find((f) => basename(f) === n),
      ).find(Boolean);
      let diagnostics = lintConfig(config, options, {
        siblings: primary === file ? siblings : [],
        source: opts.source,
        now: opts.now,
      });
      const envFilter = opts.envs?.map((e) => e.replace(/^env\./, ""));
      if (envFilter?.length) {
        diagnostics = diagnostics.filter(
          (d) => d.env === undefined || envFilter.includes(d.env ?? "top-level"),
        );
      }
      diagnostics = diagnostics.filter((d) => !suppressed(d, options, cwd));
      results.push({ file, format: config.format, diagnostics });
    } catch (err) {
      if (!(err instanceof ConfigParseError)) throw err;
      results.push({
        file,
        format: null,
        parseError: err.message,
        diagnostics: [
          {
            ruleId: "BW000",
            ruleName: "parse-error",
            severity: "error",
            message: err.message,
            file,
            line: err.line,
            column: err.column,
            docs: "https://auzanps.github.io/bindwise/reference/cli/",
          },
        ],
      });
    }
  }
  const all = results.flatMap((r) => r.diagnostics);
  return {
    cwd,
    results,
    errorCount: all.filter((d) => d.severity === "error").length,
    warningCount: all.filter((d) => d.severity === "warning").length,
    infoCount: all.filter((d) => d.severity === "info").length,
  };
}
