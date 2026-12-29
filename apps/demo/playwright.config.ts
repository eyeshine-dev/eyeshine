// Playwright configuration of the Whisker Café demo suite.
// Normal run:        pnpm e2e
// Fresh baselines:   pnpm e2e:baselines   (captured "in the morning", see e2e/playwright/support.ts)
// Regression runs:   pnpm e2e:regressions (one run per DEMO_VARIANT, checked against regressions.json)
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";
import { defineBddConfig } from "playwright-bdd";

const configDir = dirname(fileURLToPath(import.meta.url));

// Always regenerate in the main process: mtimes and file counts do not detect renames or deleted step files.
// bddgen loads this config again, so the guard prevents recursive generation; workers reuse the generated specs.
if (!process.env.BDDGEN_ALREADY_RUNNING && process.env.TEST_WORKER_INDEX === undefined) {
  const require = createRequire(import.meta.url);
  const bddgen = join(dirname(require.resolve("playwright-bdd/package.json")), "dist/cli/index.js");
  execFileSync(process.execPath, [bddgen], {
    cwd: configDir,
    stdio: "inherit",
    env: { ...process.env, BDDGEN_ALREADY_RUNNING: "1" },
  });
}

const bddTestDir = defineBddConfig({
  features: "e2e/features/**/*.feature",
  // The VS Code Playwright extension starts the test server from the workspace root.
  // Resolve this path from the config directory so BDD discovery works from any cwd.
  featuresRoot: join(configDir, "e2e/features"),
  steps: "e2e/playwright/steps/**/*.ts",
  outputDir: "e2e/playwright/.features-gen",
});

const port = Number(process.env.DEMO_PORT ?? 4173);
const demoVariant = process.env.DEMO_VARIANT ?? "";

export default defineConfig({
  testDir: bddTestDir,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["list"], ["eyeshine/playwright/reporter"]],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    locale: "en-GB",
    timezoneId: "Europe/Madrid",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
    },
    // Firefox and WebKit run in the CI matrix (scripts/browser-smoke.mjs): DEMO_BROWSERS=firefox,webkit.
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
    },
  ].filter((project) => (process.env.DEMO_BROWSERS || "chromium").split(",").includes(project.name)),
  webServer: {
    command: "node server.mjs",
    // The endpoint reports the server's variant, so an existing server is reused only when it matches.
    url: `http://127.0.0.1:${port}/__variant/${demoVariant || "none"}`,
    env: { PORT: String(port), DEMO_VARIANT: demoVariant },
    // CI and baseline capture always start their own server; normal local runs can reuse a matching variant.
    reuseExistingServer: !process.env.CI && process.env.DEMO_REUSE_SERVER !== "0",
  },
});
