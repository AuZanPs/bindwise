import { readFileSync } from "node:fs";
import { parseConfigSource } from "./load.js";
import type { WranglerConfig } from "./types.js";

export function loadConfig(file: string): WranglerConfig {
  return parseConfigSource(file, readFileSync(file, "utf8"));
}
