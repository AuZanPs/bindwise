export type Severity = "off" | "info" | "warning" | "error";
export type ReportedSeverity = Exclude<Severity, "off">;
export type ConfigFormat = "toml" | "json" | "jsonc";
export type PathSegment = string | number;

export type BindingKind =
  | "var"
  | "kv"
  | "d1"
  | "r2"
  | "durable_object"
  | "service"
  | "queue"
  | "analytics_engine"
  | "ai"
  | "browser"
  | "vectorize"
  | "hyperdrive"
  | "images"
  | "version_metadata"
  | "send_email"
  | "mtls_certificate"
  | "workflow"
  | "dispatch_namespace"
  | "pipeline"
  | "secrets_store_secret"
  | "rate_limit"
  | "assets";

export interface Binding {
  kind: BindingKind;
  name: string;
  /** The resource this binding points at (namespace id, database id, bucket, queue...), if any. */
  resource?: string | undefined;
  remote: boolean;
  raw: Record<string, unknown>;
  /** Path inside the config document, used to locate the binding for diagnostics. */
  path: PathSegment[];
}

export interface EnvBlock {
  /** `null` for the top-level (default) environment. */
  name: string | null;
  raw: Record<string, unknown>;
  bindings: Binding[];
  path: PathSegment[];
}

export interface Location {
  line: number;
  column: number;
}

export interface WranglerConfig {
  file: string;
  dir: string;
  format: ConfigFormat;
  source: string;
  raw: Record<string, unknown>;
  top: EnvBlock;
  envs: EnvBlock[];
  locate(path: PathSegment[]): Location | undefined;
}

export interface Diagnostic {
  ruleId: string;
  ruleName: string;
  severity: ReportedSeverity;
  message: string;
  file: string;
  line?: number | undefined;
  column?: number | undefined;
  env?: string | null | undefined;
  binding?: string | undefined;
  hint?: string | undefined;
  docs: string;
}

export interface Suppression {
  rule?: string;
  env?: string;
  binding?: string;
  file?: string;
}

export interface BindwiseOptions {
  rules: Record<string, Severity>;
  productionEnvs: string[];
  sourceGlobs: string[];
  compatibilityMaxAgeDays: number;
  ignore: string[];
  suppress: Suppression[];
}

export interface FileResult {
  file: string;
  format: ConfigFormat | null;
  diagnostics: Diagnostic[];
  /** Set when the file could not be parsed. */
  parseError?: string | undefined;
}

export interface CheckResult {
  cwd: string;
  results: FileResult[];
  errorCount: number;
  warningCount: number;
  infoCount: number;
}
