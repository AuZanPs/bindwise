#!/usr/bin/env node
import { existsSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { cac } from "cac";
import pc from "picocolors";
import { check, discoverConfigs } from "./check.js";
import { type DriftReport, diffDeployment, fetchDeployedSettings, scriptNameFor } from "./drift.js";
import { loadConfig } from "./fs-load.js";
import { ConfigParseError } from "./load.js";
import { buildMatrix } from "./matrix.js";
import { loadOptions, OptionsError } from "./options.js";
import { FORMATS, type Format, format, VERSION } from "./reporters/index.js";
import { docsUrl } from "./rule.js";
import { findRule, RULES } from "./rules/index.js";

class UsageError extends Error {}

const toArray = (v: unknown): string[] =>
  v === undefined
    ? []
    : (Array.isArray(v) ? v : [v]).flatMap((x) => String(x).split(",")).filter(Boolean);

function pickFormat(value: unknown): Format {
  if (value === undefined) return process.env.GITHUB_ACTIONS === "true" ? "github" : "pretty";
  if (!FORMATS.includes(value as Format)) {
    throw new UsageError(`Unknown format "${String(value)}". Use one of: ${FORMATS.join(", ")}`);
  }
  return value as Format;
}

function emit(text: string, output: unknown) {
  if (typeof output === "string" && output.length) {
    writeFileSync(output, `${text}\n`);
    process.stderr.write(`${pc.dim(`Wrote ${output}`)}\n`);
  } else {
    process.stdout.write(`${text}\n`);
  }
}

const cli = cac("bindwise");

cli
  .command("check [...paths]", "Lint every Wrangler config under the given paths")
  .option("--format <format>", `Output format: ${FORMATS.join(", ")}`)
  .option("--output <file>", "Write the report to a file instead of stdout")
  .option("--env <name>", "Only report problems for this environment (repeatable)")
  .option("--max-warnings <n>", "Exit with 1 when there are more warnings than this")
  .option("--no-source", "Skip checks that read your source code")
  .option("--quiet", "Only report errors")
  .option("--config <file>", "Path to bindwise.json")
  .example("bindwise check")
  .example("bindwise check apps/ --format sarif --output bindwise.sarif")
  .action((paths: string[], flags: Record<string, unknown>) => {
    const fmt = pickFormat(flags.format);
    const { options } = loadOptions(process.cwd(), flags.config as string | undefined);
    const result = check(paths, {
      options,
      envs: toArray(flags.env),
      source: flags.source !== false,
    });
    emit(format(result, fmt, { quiet: Boolean(flags.quiet) }), flags.output);
    const max =
      flags.maxWarnings === undefined ? Number.POSITIVE_INFINITY : Number(flags.maxWarnings);
    if (Number.isNaN(max)) throw new UsageError("--max-warnings must be a number");
    process.exitCode = result.errorCount > 0 || result.warningCount > max ? 1 : 0;
  });

cli
  .command("matrix [path]", "Show every binding across every environment")
  .option("--format <format>", "pretty or json")
  .action((path: string | undefined, flags: Record<string, unknown>) => {
    const files = discoverConfigs([path ?? "."], process.cwd());
    if (!files.length) throw new UsageError("No Wrangler config files found.");
    const matrices = files.map((f) => buildMatrix(loadConfig(f)));
    if (flags.format === "json") {
      emit(JSON.stringify(matrices, null, 2), undefined);
      return;
    }
    const out: string[] = [];
    let gaps = 0;
    for (const m of matrices) {
      out.push("", pc.bold(relative(process.cwd(), m.file) || m.file));
      if (!m.rows.length) {
        out.push(pc.dim("  No bindings declared."));
        continue;
      }
      const nameW = Math.max(7, ...m.rows.map((r) => r.name.length));
      const kindW = Math.max(4, ...m.rows.map((r) => r.kind.length));
      const colW = m.envs.map((e) => Math.max(e.length, 3));
      out.push(
        `  ${pc.dim("binding".padEnd(nameW))}  ${pc.dim("kind".padEnd(kindW))}  ${m.envs.map((e, i) => pc.dim(e.padEnd(colW[i] ?? 3))).join("  ")}`,
      );
      for (const row of m.rows) {
        const cells = m.envs.map((e, i) => {
          const cell = row.cells[e];
          const w = colW[i] ?? 3;
          if (cell?.state === "present") return pc.green("✓".padEnd(w));
          if (cell?.state === "kind-mismatch") return pc.yellow("≠".padEnd(w));
          gaps++;
          return pc.red("✗".padEnd(w));
        });
        out.push(
          `  ${row.name.padEnd(nameW)}  ${pc.dim(row.kind.padEnd(kindW))}  ${cells.join("  ")}`,
        );
      }
    }
    out.push(
      "",
      gaps
        ? `${pc.red("✗")} ${gaps} missing cell${gaps === 1 ? "" : "s"}. Run ${pc.bold("bindwise check")} for details.`
        : `${pc.green("✓")} Every binding is declared in every environment.`,
    );
    emit(out.join("\n"), undefined);
  });

cli
  .command("drift [path]", "Compare a config with the Worker that is actually deployed")
  .option("--env <name>", "Environment to compare (omit for the top level)")
  .option("--script <name>", "Deployed Worker name, if it differs from the config")
  .option("--format <format>", "pretty or json")
  .example("CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... bindwise drift --env production")
  .action(async (path: string | undefined, flags: Record<string, unknown>) => {
    const token = process.env.CLOUDFLARE_API_TOKEN;
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    if (!token || !accountId) {
      throw new UsageError(
        "Set CLOUDFLARE_API_TOKEN (Workers Scripts: Read) and CLOUDFLARE_ACCOUNT_ID to run drift.",
      );
    }
    const files = discoverConfigs([path ?? "."], process.cwd());
    if (files.length !== 1) {
      throw new UsageError(
        files.length
          ? `Found ${files.length} configs; pass the one to compare, e.g. bindwise drift apps/api`
          : "No Wrangler config file found.",
      );
    }
    const config = loadConfig(files[0] as string);
    const envName = flags.env as string | undefined;
    const env = envName === undefined ? config.top : config.envs.find((e) => e.name === envName);
    if (!env) throw new UsageError(`No env.${envName} in ${relative(process.cwd(), config.file)}`);
    const script = (flags.script as string | undefined) ?? scriptNameFor(config, env);
    if (!script) throw new UsageError("Config has no name; pass --script.");
    const deployed = await fetchDeployedSettings({ accountId, apiToken: token, script });
    const report: DriftReport = diffDeployment(config, env, deployed);
    if (flags.format === "json") emit(JSON.stringify(report, null, 2), undefined);
    else emit(formatDrift(report), undefined);
    process.exitCode = report.items.some((i) => i.severity === "error") ? 1 : 0;
  });

function formatDrift(report: DriftReport): string {
  const head = `${pc.bold(report.script)} ${pc.dim(`(${report.env === null ? "top-level" : `env.${report.env}`})`)}`;
  if (!report.items.length) return `${head}\n${pc.green("✓")} Deployed Worker matches the config.`;
  const style = { error: pc.red, warning: pc.yellow, info: pc.cyan };
  const lines = report.items.map(
    (i) => `  ${style[i.severity](i.severity.padEnd(7))} ${i.message}`,
  );
  return [
    head,
    ...lines,
    "",
    `${report.items.length} difference${report.items.length === 1 ? "" : "s"}.`,
  ].join("\n");
}

cli.command("rules [rule]", "List rules, or explain one").action((rule: string | undefined) => {
  if (rule) {
    const r = findRule(rule);
    if (!r) throw new UsageError(`Unknown rule "${rule}". Run bindwise rules to list them.`);
    emit(
      `${pc.bold(`${r.id} ${r.name}`)}  ${pc.dim(`default: ${r.severity}`)}\n\n${r.summary}\n\n${pc.dim(docsUrl(r))}`,
      undefined,
    );
    return;
  }
  const w = Math.max(...RULES.map((r) => r.name.length));
  const lines = RULES.map(
    (r) => `  ${pc.dim(r.id)}  ${r.name.padEnd(w)}  ${r.severity.padEnd(7)}  ${pc.dim(r.summary)}`,
  );
  emit([pc.bold(`${RULES.length} rules`), ...lines].join("\n"), undefined);
});

cli
  .command("init", "Write a starter bindwise.json")
  .option("--force", "Overwrite an existing file")
  .action((flags: Record<string, unknown>) => {
    const file = resolve("bindwise.json");
    if (existsSync(file) && !flags.force)
      throw new UsageError("bindwise.json already exists (use --force).");
    const starter = {
      $schema: "https://unpkg.com/bindwise/schema.json",
      productionEnvs: ["production"],
      rules: {},
      ignore: [],
    };
    writeFileSync(file, `${JSON.stringify(starter, null, 2)}\n`);
    emit(
      `${pc.green("✓")} Wrote ${relative(process.cwd(), file) || file} in ${dirname(file)}`,
      undefined,
    );
  });

cli.help();
cli.version(VERSION);

async function main() {
  try {
    cli.parse(process.argv, { run: false });
    if (!cli.matchedCommand && cli.args.length === 0 && !cli.options.help && !cli.options.version) {
      cli.outputHelp();
      return;
    }
    if (!cli.matchedCommand && cli.args.length > 0) {
      throw new UsageError(`Unknown command "${cli.args[0]}". Run bindwise --help.`);
    }
    await cli.runMatchedCommand();
  } catch (err) {
    const known =
      err instanceof UsageError ||
      err instanceof OptionsError ||
      err instanceof ConfigParseError ||
      (err instanceof Error &&
        (err.name === "CloudflareApiError" ||
          err.message.startsWith("Path not found") ||
          err.name === "CACError"));
    process.stderr.write(`${pc.red("bindwise:")} ${(err as Error).message}\n`);
    if (!known) process.stderr.write(`${(err as Error).stack ?? ""}\n`);
    process.exitCode = 2;
  }
}

void main();
