import type { SourceIndex } from "./source-index.js";
import type {
  BindwiseOptions,
  EnvBlock,
  PathSegment,
  ReportedSeverity,
  WranglerConfig,
} from "./types.js";

export const DOCS_BASE = "https://auzanps.github.io/bindwise/rules/";

export interface ReportInput {
  message: string;
  path?: PathSegment[];
  /** Point at a file other than the config (a source file, .gitignore...). */
  file?: string;
  line?: number;
  env?: string | null;
  binding?: string;
  hint?: string;
  /** Raise to error when the rule is enabled at all (e.g. a remote binding that hits production). */
  escalate?: boolean;
}

export interface RuleContext {
  config: WranglerConfig;
  options: BindwiseOptions;
  /** `null` when source checks are disabled or no source files were found. */
  sources: SourceIndex | null;
  /** Secret names known from .dev.vars*, .env* and generated Env types. */
  localSecrets: Set<string>;
  /** Local secret files (.dev.vars*, .env*) next to the config, and whether git ignores them. */
  localFiles: Array<{ file: string; ignored: boolean }>;
  /** Keys in .dev.vars.example, or null when there is no such file. */
  devVarsExample: Set<string> | null;
  /** Other Wrangler config files that live in the same directory. */
  siblings: string[];
  now: Date;
  blocks: EnvBlock[];
  isProduction(env: string | null): boolean;
  report(input: ReportInput): void;
}

export interface Rule {
  id: string;
  name: string;
  severity: ReportedSeverity;
  summary: string;
  check(ctx: RuleContext): void;
}

export function docsUrl(rule: Pick<Rule, "id" | "name">): string {
  return `${DOCS_BASE}${rule.id.toLowerCase()}-${rule.name}/`;
}

export const defineRule = (rule: Rule): Rule => rule;
