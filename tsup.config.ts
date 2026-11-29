import { readFileSync } from "node:fs";
import { defineConfig } from "tsup";

const pkg = JSON.parse(readFileSync("./package.json", "utf8")) as { version: string };

export default defineConfig({
  entry: { index: "src/index.ts", core: "src/core.ts", cli: "src/cli.ts" },
  format: ["esm"],
  target: "node20",
  platform: "node",
  dts: { entry: { index: "src/index.ts", core: "src/core.ts" } },
  clean: true,
  sourcemap: true,
  splitting: true,
  define: { __BINDWISE_VERSION__: JSON.stringify(pkg.version) },
});
