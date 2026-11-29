import type { BindwiseOptions } from "./types.js";

export const DEFAULT_OPTIONS: BindwiseOptions = {
  rules: {},
  productionEnvs: ["production", "prod", "live"],
  sourceGlobs: ["src/**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}"],
  compatibilityMaxAgeDays: 365,
  ignore: [],
  suppress: [],
};
