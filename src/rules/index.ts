import type { Rule } from "../rule.js";
import {
  devVarsIgnored,
  multipleConfigFiles,
  nodejsCompat,
  secretInVars,
  secretsRequired,
  undeclaredBinding,
  unusedBinding,
} from "./code.js";
import {
  assetsPartialOverride,
  envMissingBinding,
  envMissingVar,
  serviceEnvTarget,
  sharedResource,
  workersDevProduction,
} from "./environments.js";
import {
  compatibilityDate,
  doMissingMigration,
  duplicateBinding,
  missingResourceId,
  remoteBinding,
} from "./resources.js";

export const RULES: Rule[] = [
  envMissingBinding,
  envMissingVar,
  serviceEnvTarget,
  sharedResource,
  missingResourceId,
  remoteBinding,
  secretInVars,
  compatibilityDate,
  doMissingMigration,
  duplicateBinding,
  undeclaredBinding,
  unusedBinding,
  nodejsCompat,
  assetsPartialOverride,
  workersDevProduction,
  multipleConfigFiles,
  devVarsIgnored,
  secretsRequired,
];

export function findRule(idOrName: string): Rule | undefined {
  const key = idOrName.trim().toLowerCase();
  return RULES.find((r) => r.id.toLowerCase() === key || r.name === key);
}
