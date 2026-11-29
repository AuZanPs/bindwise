import { DEFAULT_OPTIONS } from "./options-defaults.js";
import { docsUrl, type ReportInput, type RuleContext } from "./rule.js";
import { RULES } from "./rules/index.js";
import type { SourceIndex } from "./source-index.js";
import type {
  BindwiseOptions,
  Diagnostic,
  ReportedSeverity,
  Severity,
  WranglerConfig,
} from "./types.js";

export interface LintInputs {
  sources?: SourceIndex | null;
  localSecrets?: Set<string>;
  localFiles?: Array<{ file: string; ignored: boolean }>;
  devVarsExample?: Set<string> | null;
  siblings?: string[];
  now?: Date;
}

function resolveSeverity(
  options: BindwiseOptions,
  id: string,
  name: string,
  fallback: ReportedSeverity,
): Severity {
  return options.rules[id] ?? options.rules[id.toLowerCase()] ?? options.rules[name] ?? fallback;
}

const RANK: Record<ReportedSeverity, number> = { error: 0, warning: 1, info: 2 };

/**
 * Lint a parsed config. Pure: it never touches the filesystem, so it runs in Workers too.
 * Rules that need source code or local files only run when those inputs are provided.
 */
export function lintParsed(
  config: WranglerConfig,
  options: Partial<BindwiseOptions> = {},
  inputs: LintInputs = {},
): Diagnostic[] {
  const opts: BindwiseOptions = { ...DEFAULT_OPTIONS, ...options } as BindwiseOptions;
  const productionEnvs = new Set(opts.productionEnvs.map((e) => e.toLowerCase()));
  const diagnostics: Diagnostic[] = [];
  for (const rule of RULES) {
    const configured = resolveSeverity(opts, rule.id, rule.name, rule.severity);
    if (configured === "off") continue;
    const report = (input: ReportInput) => {
      const loc =
        input.line !== undefined
          ? { line: input.line, column: 1 }
          : input.path
            ? config.locate(input.path)
            : undefined;
      diagnostics.push({
        ruleId: rule.id,
        ruleName: rule.name,
        severity: input.escalate ? "error" : configured,
        message: input.message,
        file: input.file ?? config.file,
        line: loc?.line,
        column: loc?.column,
        env: input.env,
        binding: input.binding,
        hint: input.hint,
        docs: docsUrl(rule),
      });
    };
    const ctx: RuleContext = {
      config,
      options: opts,
      sources: inputs.sources ?? null,
      localSecrets: inputs.localSecrets ?? new Set(),
      localFiles: inputs.localFiles ?? [],
      devVarsExample: inputs.devVarsExample ?? null,
      siblings: inputs.siblings ?? [],
      now: inputs.now ?? new Date(),
      blocks: [config.top, ...config.envs],
      isProduction: (env) => env !== null && productionEnvs.has(env.toLowerCase()),
      report,
    };
    rule.check(ctx);
  }
  return diagnostics.sort(
    (a, b) =>
      a.file.localeCompare(b.file) ||
      (a.line ?? 0) - (b.line ?? 0) ||
      RANK[a.severity] - RANK[b.severity] ||
      a.ruleId.localeCompare(b.ruleId),
  );
}
