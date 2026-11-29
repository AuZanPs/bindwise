import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { globSync } from "tinyglobby";
import { parseDotenvKeys, type SourceFile } from "./source-index.js";

export {
  indexSources,
  parseDotenvKeys,
  type SourceFile,
  type SourceIndex,
} from "./source-index.js";

export function readSources(dir: string, globs: string[]): SourceFile[] {
  const files = globSync(globs, {
    cwd: dir,
    absolute: true,
    ignore: [
      "**/node_modules/**",
      "**/.wrangler/**",
      "**/dist/**",
      "**/*.d.ts",
      "**/*.test.*",
      "**/*.spec.*",
    ],
  });
  return files.sort().map((file) => ({ file, text: readFileSync(file, "utf8") }));
}

/** Names of secrets known locally: .dev.vars*, .env*, and the Env interface from `wrangler types`. */
export function knownSecretNames(dir: string): Set<string> {
  const names = new Set<string>();
  const envFiles = [
    ".dev.vars",
    ".dev.vars.example",
    ".env",
    ".env.example",
    ".env.local",
    ".dev.vars.local",
  ];
  for (const name of envFiles) {
    const file = join(dir, name);
    if (!existsSync(file)) continue;
    for (const key of parseDotenvKeys(readFileSync(file, "utf8"))) names.add(key);
  }
  for (const name of ["worker-configuration.d.ts", "src/worker-configuration.d.ts"]) {
    const file = join(dir, name);
    if (!existsSync(file)) continue;
    const text = readFileSync(file, "utf8");
    for (const block of text.matchAll(
      /interface\s+\w*Env\w*\s*(?:extends[^{]*)?\{([\s\S]*?)\n\s*\}/g,
    )) {
      for (const m of (block[1] ?? "").matchAll(
        /^\s*(?:readonly\s+)?["']?([A-Za-z_$][\w$]*)["']?\??\s*:/gm,
      )) {
        if (m[1]) names.add(m[1]);
      }
    }
  }
  return names;
}
