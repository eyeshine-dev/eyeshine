// Builds public/sample-report: the report of a real run of the demo suite, with one check of each interesting kind.
//   node scripts/sample-report.mjs       (needs the package built and Playwright's Chromium)
//
// The demo server serves one broken variant at a time. This one serves the home page with a change nobody can see
// (rescued by the AI) and the menu with a wrong price (rejected); the AI answers are the demo's recorded ones.
import { spawnSync } from "node:child_process";
import { cpSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const demo = join(root, "apps/demo");
const target = join(root, "website/public/sample-report");
const PORT = "4377";

const server = `
import { createServer } from "node:http";
import { parentPort } from "node:worker_threads";
import { createDemoServer } from ${JSON.stringify(new URL(`file://${demo}/server.mjs`).href)};
const site = createDemoServer({ root: ${JSON.stringify(join(demo, "site"))} });
const variants = { "/": "render-noise", "/index.html": "render-noise", "/menu.html": "price-change" };
createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const variant = variants[url.pathname];
  if (variant) url.searchParams.set("variant", variant);
  req.url = url.pathname + url.search;
  site.emit("request", req, res);
}).listen(${PORT}, "127.0.0.1", () => parentPort.postMessage("ready"));
`;
const worker = new Worker(new URL(`data:text/javascript,${encodeURIComponent(server)}`));
await new Promise((done) => worker.once("message", done));
const env = { ...process.env, DEMO_PORT: PORT, DEMO_VARIANT: "", EYESHINE_AI_REPLAY: "replay", CI: "" };
const run = (...args) => spawnSync("pnpm", ["exec", ...args], { cwd: demo, env, encoding: "utf8" });
const test = run("playwright", "test", "--update-snapshots=none");
const report = run("eyeshine", "report");
await worker.terminate();

const latest = JSON.parse(readFileSync(join(demo, ".eyeshine/latest.json"), "utf8"));
const manifest = JSON.parse(readFileSync(join(demo, ".eyeshine", latest.manifest), "utf8"));
const { summary } = manifest;
if (summary.passed !== 4 || summary.aiRescued !== 1 || summary.aiRejected !== 2) {
  console.error(test.stdout, report.stderr);
  throw new Error(`Unexpected run: ${JSON.stringify(summary)}`);
}
rmSync(target, { recursive: true, force: true });
cpSync(join(demo, ".eyeshine", dirname(latest.manifest)), target, {
  recursive: true,
  filter: (path) => !path.endsWith(".json") && !path.endsWith("/checks"),
});
renameSync(join(target, "report.html"), join(target, "index.html"));
console.log(`✓ sample report (${manifest.checks.length} checks)`);
