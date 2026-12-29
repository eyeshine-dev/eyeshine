// Captures fresh baselines "in the morning" (see e2e/playwright/support.ts) and records the AI answers they need.
// Usage: pnpm e2e:baselines [extra playwright args]
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/**
 * Runs Playwright with fresh baseline settings. Baseline capture must not reuse a server from another checkout:
 * `DEMO_REUSE_SERVER=0` makes Playwright fail instead of silently capturing a different site.
 * @param {string[]} [argv] extra Playwright arguments
 * @param {typeof spawnSync} [spawn] process spawner, injectable for tests
 * @returns {number} process exit code
 */
export function main(argv = process.argv.slice(2), spawn = spawnSync) {
  const env = {
    ...process.env,
    DEMO_CLOCK: "2026-12-14T09:30:00+01:00",
    DEMO_PROMO: "0",
    DEMO_VARIANT: "",
    DEMO_REUSE_SERVER: "0",
  };
  const result = spawn("pnpm", ["exec", "playwright", "test", "--update-snapshots=all", ...argv], {
    env,
    stdio: "inherit",
  });
  return result.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
