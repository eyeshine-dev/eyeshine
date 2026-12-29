import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Tests import the library from its sources, so they never depend on a stale (or missing) build of `dist/`.
  resolve: {
    alias: { eyeshine: fileURLToPath(new URL("../../packages/eyeshine/src/index.ts", import.meta.url)) },
  },
  test: { include: ["*.test.mjs", "scripts/**/*.test.mjs"], environment: "node", passWithNoTests: true },
});
