import { defineConfig } from "vitest/config";

export default defineConfig({
  define: { __BINDWISE_VERSION__: JSON.stringify("0.0.0-test") },
  test: {
    include: ["test/**/*.test.ts"],
    coverage: { include: ["src/**"], reporter: ["text", "lcov"] },
  },
});
