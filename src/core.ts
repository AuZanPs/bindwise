/**
 * Runtime-agnostic entry point: no filesystem access, safe to bundle into a Worker.
 * Lints a config you already have in memory (no source-code or .gitignore checks).
 */
export { BINDING_SPECS, KIND_LABELS } from "./bindings.js";
export type {
  DeployedBinding,
  DeployedSettings,
  DriftItem,
  DriftKind,
  DriftReport,
} from "./drift.js";
export {
  CloudflareApiError,
  diffDeployment,
  fetchDeployedSettings,
  scriptNameFor,
} from "./drift.js";
export { type LintInputs, lintParsed } from "./engine.js";
export { ConfigParseError, envLabel, parseConfigSource } from "./load.js";
export { buildMatrix } from "./matrix.js";
export { DEFAULT_OPTIONS } from "./options-defaults.js";
export { formatJson, formatMarkdown, formatSarif } from "./reporters/pure.js";
export { findRule, RULES } from "./rules/index.js";
export { indexSources, type SourceFile, type SourceIndex } from "./source-index.js";
export type * from "./types.js";
