import { defineConfig } from "tsdown";

export default defineConfig([
  {
    entry: {
      index: "src/index.ts",
      "playwright/index": "src/playwright/index.ts",
      "playwright/reporter": "src/playwright/reporter.ts",
      "playwright/steps": "src/playwright/steps.ts",
      "cypress/index": "src/cypress/index.ts",
      "cypress/steps": "src/cypress/steps.ts",
      "cypress/plugin": "src/cypress/plugin.ts",
      "cli/bin": "src/cli/bin.ts",
    },
    format: "esm",
    platform: "node",
    target: "node22",
    dts: true,
    clean: true,
    sourcemap: true,
    external: ["@playwright/test", "cypress"],
  },
  // The review UI app is a standalone browser bundle: no shared chunks, the server serves one file.
  {
    entry: { "ui/app": "src/ui/app/main.ts" },
    format: "esm",
    platform: "browser",
    target: "es2022",
    dts: false,
    clean: false,
    sourcemap: true,
  },
]);
