// Opens a report with many checks in a real browser and uses its index and its search, which unit tests cannot do.
//   node scripts/report-check.mjs --browser=chromium|firefox|webkit [--screenshots <dir>]
// Needs the package built and the browser installed.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, firefox, webkit } from "@playwright/test";

const demo = join(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(demo, "../../packages/eyeshine/dist/cli/bin.mjs");
const name =
  process.argv.find((arg) => arg.startsWith("--browser="))?.slice("--browser=".length) ?? "chromium";
const at = process.argv.indexOf("--screenshots");
const shots = at > 0 ? process.argv[at + 1] : undefined;
const TOTAL = 240;

/** A finished run: pages of a café with accents in their titles, three failures and a check of two projects. */
function makeRun(root) {
  const pictures = join(demo, "eyeshine/baselines/chromium-1280x800@1x-linux");
  const kinds = [
    { file: "menu--menu--menu-page--page.png", width: 1280, height: 800, title: "Menú" },
    { file: "book--booking--booking-form--form.png", width: 480, height: 466, title: "Reserva" },
  ];
  const run = { id: "20261229-120000-abcd", runner: "playwright", startedAt: "2026-12-29T12:00:00.000Z" };
  const dir = join(root, ".eyeshine/runs", run.id);
  const checks = Array.from({ length: TOTAL }, (_, i) => {
    const { file, width, height, title } = kinds[i % 2];
    const status = i % 100 === 7 ? "failed" : "passed";
    const id = `cafe--${title === "Menú" ? "menu" : "reserva"}--mesa-${i}`;
    mkdirSync(join(dir, id), { recursive: true });
    const artifacts = {};
    for (const kind of ["baseline", "actual", "diff"]) {
      artifacts[kind] = `${id}/${kind}.png`;
      copyFileSync(join(pictures, file), join(dir, artifacts[kind]));
    }
    return {
      id,
      name: id,
      test: { title: `mesa ${i}`, titlePath: ["Café", title, `mesa ${i}`], file: "tests/cafe.spec.ts" },
      fingerprint: "fp",
      status,
      baseline: { source: "exact" },
      artifacts,
      image: { width, height, dpr: 1 },
      regions: [],
      clusters: [],
      durationMs: 1,
    };
  });
  const failed = checks.filter((check) => check.status === "failed").length;
  const summary = {
    total: TOTAL,
    passed: TOTAL - failed,
    failed,
    new: 0,
    aiRescued: 0,
    aiRejected: 0,
    error: 0,
  };
  const manifest = {
    schemaVersion: 1,
    tool: { name: "eyeshine", version: "0.0.0" },
    run,
    checks,
    summary: { ...summary, pendingReview: 0 },
  };
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
  writeFileSync(
    join(root, ".eyeshine/latest.json"),
    JSON.stringify({ runId: run.id, manifest: `runs/${run.id}/manifest.json` }),
  );
  return join(dir, "report.html");
}

const problems = [];
const check = (label, passed, detail = "") => {
  console.log(`${passed ? "✓" : "✗"} ${label}${detail === "" ? "" : ` (${detail})`}`);
  if (!passed) problems.push(label);
};

const root = mkdtempSync(join(tmpdir(), "eyeshine-report-check-"));
const browser = await { chromium, firefox, webkit }[name].launch();
try {
  const inRun = makeRun(root);
  const single = join(root, "report.html");
  for (const args of [["report"], ["report", "--single-file", single]]) {
    const { status, stderr } = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: "utf8" });
    if (status !== 0) throw new Error(stderr);
  }

  for (const [kind, file] of Object.entries({ "report of the run": inRun, "single file": single })) {
    console.log(`== ${name}, ${kind}`);
    const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
    await page.goto(pathToFileURL(file).href);
    const visible = () => page.locator("main > .check:not([hidden])").count();
    const found = () => page.locator(".found").textContent();
    const top = (id) =>
      page.locator(`[id="check-${id}"]`).evaluate((e) => Math.round(e.getBoundingClientRect().top));
    const input = page.locator(".search input");

    check("one link per check", (await page.locator(".index li a").count()) === TOTAL);
    await page.locator('.index a[href="#check-cafe--reserva--mesa-181"]').click();
    await page.waitForTimeout(1200); // The images of the way load now.
    const y = await top("cafe--reserva--mesa-181");
    check("a link goes to its check, and images do not push it away", y >= 0 && y < 60, `top ${y}`);
    const marked = await page.locator(".index a[aria-current]").textContent();
    check("the index marks the check on the screen", marked?.includes("mesa 181"), marked ?? "nothing");
    const inside = await page.locator(".index a[aria-current]").evaluate((e) => {
      const [box, index] = [e.getBoundingClientRect(), e.closest(".index").getBoundingClientRect()];
      return box.top >= index.top && box.bottom <= index.bottom + 1;
    });
    check("and shows it", inside);

    await page.locator("h1").click();
    await page.keyboard.press("/");
    check("/ goes to the search", await input.evaluate((e) => e === document.activeElement));
    await page.keyboard.type("MENU cafe 14");
    // 14, 114, 140, 142, 144, 146, 148 and 214: even numbers are the menu. The first one is 14.
    check("finds without accents or capitals, in any order", (await visible()) === 8, `${await visible()}`);
    check("says how many", (await found()) === `8 of ${TOTAL}`, (await found()) ?? "");
    if (shots) await page.screenshot({ path: join(shots, `${name}-search.png`) });
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    const first = await top("cafe--menu--mesa-14");
    check("Enter goes to the first one", first >= 0 && first < 300, `top ${first}`);
    await input.fill("nothing like this");
    check("says when there is none", (await found()) === "No check matches" && (await visible()) === 0);
    await input.press("Escape");
    check("Escape shows all again", (await visible()) === TOTAL && (await input.inputValue()) === "");
    check("without errors in the console", errors.length === 0, errors.join(" | ").slice(0, 300));
    if (shots) await page.screenshot({ path: join(shots, `${name}-report.png`) });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${pathToFileURL(file).href}#check-cafe--menu--mesa-40`);
    await page.waitForTimeout(500);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check("fits on a phone", over <= 0, `${over}`);
    if (shots) await page.screenshot({ path: join(shots, `${name}-phone.png`) });
    await page.locator('[id="check-cafe--menu--mesa-40"] .to-index').click();
    await page.waitForTimeout(300);
    const index = await page.locator("#index").evaluate((e) => Math.round(e.getBoundingClientRect().top));
    check("and each check goes back to the index", index >= 0 && index < 200, `top ${index}`);
    await page.close();
  }

  console.log(`== ${name}, scripts`);
  const forged = join(root, "forged.html");
  const html = readFileSync(single, "utf8").replace("<main>", "<main><script>window.forged = true</script>");
  writeFileSync(forged, html);
  const page = await browser.newPage();
  await page.goto(pathToFileURL(forged).href);
  check(
    "no other script runs",
    (await page.evaluate(() => window.forged)) === undefined && (await page.locator(".search").isVisible()),
  );
  await page.close();
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 1360, height: 900 },
  });
  const plain = await context.newPage();
  await plain.goto(pathToFileURL(single).href);
  check("without scripts there is no search box", !(await plain.locator(".search").isVisible()));
  await plain.locator('.index a[href="#check-cafe--menu--mesa-30"]').click();
  check("and the links still work", plain.url().endsWith("#check-cafe--menu--mesa-30"));
  await context.close();
} finally {
  await browser.close();
  rmSync(root, { recursive: true, force: true });
}
console.log(
  problems.length === 0 ? `✓ report check (${name})` : `✗ report check (${name}): ${problems.length}`,
);
process.exitCode = problems.length === 0 ? 0 : 1;
