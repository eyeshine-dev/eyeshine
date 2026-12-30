// Rebuilds the pictures of the website (src/assets/shots, src/assets/spot) from a real run of the tutorial:
//   node scripts/tutorial.mjs playwright --keep <dir> && node scripts/screenshots.mjs <dir>
// Needs network access: GitHub renders the pull-request comment's Markdown (api.github.com/markdown).
import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { edits } from "../tutorial/steps.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const { chromium } = createRequire(join(root, "apps/demo/package.json"))("@playwright/test");
const { PNG } = createRequire(join(root, "packages/eyeshine/package.json"))("pngjs");
const cli = join(root, "packages/eyeshine/dist/cli/bin.mjs");
const assets = join(root, "website/src/assets");
const keep = resolve(process.argv[2] ?? "");
const CHECK = "menu--price-list--page";
mkdirSync(join(assets, "shots"), { recursive: true });
mkdirSync(join(assets, "spot"), { recursive: true });

/** A copy of a kept project; the model label says what the answers are: recorded, not from the configured model. */
function project(name) {
  const dir = join(mkdtempSync(join(tmpdir(), "eyeshine-shots-")), "cat-cafe");
  cpSync(join(keep, "playwright", name), dir, { recursive: true });
  const latest = JSON.parse(readFileSync(join(dir, ".eyeshine/latest.json"), "utf8"));
  const file = join(dir, ".eyeshine", latest.manifest);
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  for (const check of manifest.checks)
    for (const verdict of check.ai?.verdicts ?? [])
      Object.assign(verdict, { provider: "recorded", model: "vision-model" });
  writeFileSync(file, JSON.stringify(manifest, null, 2));
  for (const run of readdirSync(join(dir, ".eyeshine/runs")))
    if (run !== latest.runId) rmSync(join(dir, ".eyeshine/runs", run), { recursive: true });
  // The configuration imports "eyeshine", which is not installed in the copy.
  rmSync(join(dir, "eyeshine.config.ts"), { force: true });
  return { dir, runDir: dirname(file), runId: latest.runId, check: manifest.checks[0] };
}

const browser = await chromium.launch();

/** Starts the review UI in a copy of a kept project. */
async function startUi(name, prepare = () => {}) {
  const copy = project(name);
  prepare(copy.dir);
  const ui = spawn("node", [cli, "ui"], { cwd: copy.dir });
  const url = await new Promise((done) => {
    ui.stdout.on("data", (chunk) => {
      const match = String(chunk).match(/http:\/\/\S+/);
      if (match) done(match[0]);
    });
  });
  return { ...copy, url, stop: () => ui.kill() };
}

async function uiShots(name, shots, prepare) {
  const { url, runId, stop } = await startUi(name, prepare);
  for (const colorScheme of ["light", "dark"]) {
    const page = await browser.newPage({
      viewport: { width: 1200, height: 760 },
      deviceScaleFactor: 1.5,
      colorScheme,
    });
    await page.goto(url);
    await page.waitForSelector(".run a");
    for (const { file, route, height, act } of shots) {
      await page.goto(`${new URL(url).origin}/#/runs/${runId}/${route}`);
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(300);
      if (height) await page.setViewportSize({ width: 1200, height });
      if (act) await act(page);
      await page.screenshot({ path: join(assets, "shots", `${file}-${colorScheme}.png`) });
    }
    await page.close();
  }
  stop();
}

/** Draws a region of the editor's current type around `target` (CSS pixels of the captured page). */
async function draw(page, target) {
  const canvas = await page.locator(".editor-canvas").boundingBox();
  const scale = canvas.width / 1280;
  await page.mouse.move(canvas.x + target.x * scale, canvas.y + target.y * scale);
  await page.mouse.down();
  await page.mouse.move(
    canvas.x + (target.x + target.width) * scale,
    canvas.y + (target.y + target.height) * scale,
    { steps: 8 },
  );
  await page.mouse.up();
  await page.waitForTimeout(200);
}

const OFFER = { x: 352, y: 183, width: 470, height: 32 };
const CLOCK = { x: 392, y: 183, width: 104, height: 32 };
const RULE = "A café offer. Any discount or deal is fine; anything else, such as a closing notice, is not.";

await uiShots("failed", [
  { file: "ui-failed", route: `checks/${CHECK}`, height: 460 },
  { file: "ui-diff", route: `checks/${CHECK}?mode=diff`, height: 560 },
]);
await uiShots("clock", [
  {
    file: "ui-regions",
    route: `checks/${CHECK}/regions`,
    height: 700,
    act: async (page) => {
      await page.click('.toolbar button:has-text("Ignore")');
      await draw(page, CLOCK);
    },
  },
]);

// "Try this rule" asks a stand-in model that gives the recorded answer.
const answers = JSON.parse(readFileSync(join(root, "website/tutorial/ai-answers.json"), "utf8"));
const model = createServer((req, res) => {
  req.resume();
  res.writeHead(200, { "content-type": "application/json" });
  res.end(
    JSON.stringify({
      choices: [{ message: { role: "assistant", content: JSON.stringify(answers.reject) } }],
    }),
  );
});
await new Promise((done) => model.listen(0, "127.0.0.1", done));
await uiShots(
  "rejected",
  [
    { file: "ui-rejected", route: `checks/${CHECK}`, height: 640 },
    {
      file: "ui-try",
      route: `checks/${CHECK}/regions`,
      height: 900,
      act: async (page) => {
        await page.click('.toolbar button:has-text("AI rule")');
        await draw(page, OFFER);
        await page.fill('.rule [name="name"]', "offer");
        await page.fill('.rule [name="prompt"]', RULE);
        await page.click('[data-action="try"]');
        await page.waitForSelector(".try-result");
      },
    },
  ],
  (dir) =>
    writeFileSync(
      join(dir, "eyeshine.config.json"),
      JSON.stringify({
        ai: {
          provider: {
            type: "openai-compatible",
            baseURL: `http://127.0.0.1:${model.address().port}/v1`,
            model: "vision-model",
          },
        },
      }),
    ),
);
model.close();
await uiShots("rescued", [{ file: "ui-rescued", route: `checks/${CHECK}`, height: 890 }]);

// The report, as `eyeshine report` writes it.
{
  const page = await browser.newPage({ viewport: { width: 1200, height: 720 }, deviceScaleFactor: 1.5 });
  await page.goto(`file://${join(root, "website/public/sample-report/index.html")}`);
  await page.screenshot({ path: join(assets, "shots/report.png") });
  await page.close();
}

// A short video of a review: from the inbox to the approval.
{
  const { url, dir, stop } = await startUi("rescued");
  const size = { width: 1200, height: 860 };
  const context = await browser.newContext({
    viewport: size,
    colorScheme: "dark",
    recordVideo: { dir, size },
  });
  await context.addInitScript(() => {
    localStorage.setItem("eyeshine.reviewer", "ana");
    addEventListener("DOMContentLoaded", () => {
      const cursor = document.createElement("div");
      cursor.style.cssText =
        "position:fixed;z-index:99;width:22px;height:22px;margin:-11px;border-radius:50%;background:#ffcf5acc;box-shadow:0 0 0 6px #ffcf5a33;pointer-events:none;left:600px;top:400px;transition:transform .12s";
      document.documentElement.append(cursor);
      addEventListener("mousemove", (e) =>
        Object.assign(cursor.style, { left: `${e.clientX}px`, top: `${e.clientY}px` }),
      );
      addEventListener("mousedown", () => (cursor.style.transform = "scale(.7)"));
      addEventListener("mouseup", () => (cursor.style.transform = ""));
    });
  });
  const recording = Date.now();
  const page = await context.newPage();
  const click = async (selector) => {
    const box = await page.locator(selector).first().boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 28 });
    await page.waitForTimeout(250);
    await page.mouse.down();
    await page.waitForTimeout(90);
    await page.mouse.up();
  };
  await page.goto(url);
  await page.waitForSelector(".run a");
  await page.waitForTimeout(900);
  await click(".run a");
  await page.waitForSelector(".check-row a");
  await page.waitForTimeout(700);
  await click(".check-row a");
  await page.waitForSelector(".compare");
  const comparison = (Date.now() - recording) / 1000 + 0.2;
  await page.waitForTimeout(1800);
  await click('[data-mode="slider"]');
  await page.waitForSelector("[data-slider]");
  const slider = await page.locator("[data-slider]").boundingBox();
  const y = slider.y + slider.height / 2;
  await page.mouse.move(slider.x + slider.width / 2, y, { steps: 20 });
  await page.mouse.down();
  await page.mouse.move(slider.x + slider.width * 0.2, y, { steps: 40 });
  await page.mouse.move(slider.x + slider.width * 0.8, y, { steps: 60 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  await click('[data-mode="side-by-side"]');
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(root, "website/public/review-poster.png") });
  await click('.decide button[value="approve"]');
  await page.waitForTimeout(2600);
  await context.close();
  stop();
  const video = join(root, "website/public/review.mp4");
  const args = [
    "-y",
    "-i",
    await page.video().path(),
    "-an",
    "-c:v",
    "libx264",
    "-crf",
    "30",
    "-preset",
    "veryslow",
  ];
  const ffmpeg = spawnSync("ffmpeg", [...args, "-pix_fmt", "yuv420p", "-movflags", "+faststart", video], {
    encoding: "utf8",
  });
  if (ffmpeg.status !== 0) throw new Error(ffmpeg.stderr);

  // The same review for the README, which cannot play a video: from the comparison on, without the lists before it.
  const filter =
    "fps=12,scale=1000:-1:flags=lanczos,tpad=stop_mode=clone:stop_duration=1.2,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle";
  const target = join(root, "docs/assets/review.gif");
  const gif = spawnSync(
    "ffmpeg",
    ["-y", "-ss", String(comparison), "-i", video, "-filter_complex", filter, target],
    { encoding: "utf8" },
  );
  if (gif.status !== 0) throw new Error(gif.stderr);
}

// Spot the difference: the two captures, cropped, and a transparent picture with the changed pixels only.
const CROP = { x: 320, y: 24, width: 640, height: 340 };
{
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const capture = async (html) => {
    await page.setContent(html);
    return page.screenshot();
  };
  const html = readFileSync(join(root, "website/tutorial/project/index.html"), "utf8");
  const edit = (text, { from, to }) => text.replace(from, to);
  const before = await capture(html);
  const cases = {
    price: await capture(edit(html, edits.price)),
    nudge: await capture(edit(html, edits.nudge)),
  };
  const dir = mkdtempSync(join(tmpdir(), "eyeshine-spot-"));
  const save = (name, png) => writeFileSync(join(assets, "spot", `${name}.png`), PNG.sync.write(png));
  const crop = (bytes) => {
    const target = new PNG({ width: CROP.width, height: CROP.height });
    PNG.bitblt(PNG.sync.read(bytes), target, CROP.x, CROP.y, CROP.width, CROP.height, 0, 0);
    return target;
  };
  save("before", crop(before));
  await page.close();
  const large = await browser.newPage({ viewport: { width: 960, height: 420 }, deviceScaleFactor: 2 });
  await large.setContent(html);
  await large.screenshot({ path: join(assets, "shots/cafe.png") });
  await large.close();
  writeFileSync(join(dir, "before.png"), before);
  const counts = {};
  for (const [name, after] of Object.entries(cases)) {
    writeFileSync(join(dir, "after.png"), after);
    const args = [cli, "compare", "before.png", "after.png", "--diff", "diff.png"];
    const { stdout } = spawnSync("node", args, { cwd: dir, encoding: "utf8" });
    counts[name] = Number(stdout.match(/(\d+) pixels/)[1]);
    const glow = crop(readFileSync(join(dir, "diff.png")));
    let changed = 0;
    for (let i = 0; i < glow.data.length; i += 4) {
      const isChanged = glow.data[i] > 200 && glow.data[i + 1] < 90 && glow.data[i + 2] < 90;
      changed += Number(isChanged);
      glow.data.set(isChanged ? [255, 255, 255, 255] : [0, 0, 0, 0], i);
    }
    if (changed !== counts[name])
      throw new Error(`${name}: ${changed} changed pixels in the crop, ${counts[name]} in the page`);
    save(name, crop(after));
    save(`${name}-glow`, glow);
  }
  writeFileSync(join(assets, "spot/pixels.json"), `${JSON.stringify(counts, null, 2)}\n`);
  console.log("spot the difference:", counts);
}

// Pull requests: `eyeshine github` and `eyeshine github review` against a stand-in GitHub that keeps comments, statuses
// and commits. The comments are eyeshine's own, their Markdown is rendered by GitHub; only the frame is drawn here.
const SHA = "4c1f0de".padEnd(40, "0");
const BOT = "github-actions[bot]";

async function pullRequest(name, ...options) {
  const { dir, runDir, check } = project(name);
  const comments = [];
  let status;
  const api = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      const reply = (value, code = 200) => {
        res.writeHead(code, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      const data = body === "" ? {} : JSON.parse(body);
      const path = req.url.replace("/repos/whisker/cafe", "");
      const id = Number(path.match(/^\/issues\/comments\/(\d+)$/)?.[1]);
      if (path.startsWith("/statuses/")) status = data;
      if (req.method === "PATCH" && id) comments.find((c) => c.id === id).body = data.body;
      if (req.method === "POST" && path === "/issues/7/comments")
        comments.push({ id: comments.length + 1, body: data.body, user: { login: BOT } });
      if (req.method === "GET" && path.startsWith("/issues/7/comments")) return reply(comments);
      if (path.endsWith("/permission")) return reply({ permission: "write" });
      if (path === "/pulls/7") {
        const repo = { full_name: "whisker/cafe" };
        return reply({
          number: 7,
          state: "open",
          user: { login: "luis" },
          head: { sha: SHA, ref: "new-prices", repo },
          base: { repo },
        });
      }
      // Only the images branch has files: the project of the pull request starts without baselines for Linux.
      if (path.startsWith("/contents/"))
        return path.includes("/pr-7/")
          ? reply({ type: "file", sha: "b10b".padEnd(40, "0") })
          : reply({}, 404);
      if (path === `/git/commits/${SHA}`) return reply({ tree: { sha: "7ree" } });
      if (req.method === "GET") return reply({}, 404);
      reply({ id: comments.length, sha: SHA, object: { sha: SHA } }, 201);
    });
  });
  await new Promise((done) => api.listen(0, "127.0.0.1", done));
  const run = async (event, ...args) => {
    const file = join(dir, "event.json");
    writeFileSync(file, JSON.stringify(event));
    const env = {
      ...process.env,
      GITHUB_ACTIONS: "true",
      GITHUB_TOKEN: "t",
      GITHUB_REPOSITORY: "whisker/cafe",
      GITHUB_API_URL: `http://127.0.0.1:${api.address().port}`,
      GITHUB_EVENT_PATH: file,
      GITHUB_WORKSPACE: dir,
      GITHUB_STEP_SUMMARY: join(dir, "summary.md"),
    };
    const child = spawn("node", [cli, "github", ...args], { cwd: dir, env });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (output += chunk));
    const code = await new Promise((done) => child.on("close", done));
    if (code !== 0) throw new Error(output);
    return output;
  };
  await run({ pull_request: { number: 7, head: { sha: SHA } } }, ...options);
  return {
    comments,
    status: () => status,
    close: () => api.close(),
    /** A person ticks a box of the bot's comment. */
    tick: async (box) => {
      const sticky = comments.find((c) => c.body.includes("<!-- eyeshine:summary -->"));
      const from = sticky.body;
      sticky.body = from.replace(new RegExp(`- \\[ \\] (.*<!-- eyeshine:${box}:)`), "- [x] $1");
      if (sticky.body === from) throw new Error(`No box "${box}"`);
      return run(
        {
          action: "edited",
          changes: { body: { from } },
          issue: { number: 7, pull_request: {} },
          comment: { id: sticky.id, body: sticky.body, user: { login: BOT } },
          sender: { login: "ana" },
        },
        "review",
        "--dispatch-workflow",
        "visual.yml",
      );
    },
    image: (kind) => {
      const file = check.artifacts[kind];
      return file && `data:image/png;base64,${readFileSync(join(runDir, file)).toString("base64")}`;
    },
  };
}

const CSS = `body{margin:0;padding:20px;background:#fff;color:#1f2328;font:14px/1.5 -apple-system,"Segoe UI","Noto Sans",Helvetica,Arial,sans-serif}
  main{display:grid;gap:16px} .box{border:1px solid #d1d9e0;border-radius:6px} .top{padding:8px 16px;background:#f6f8fa;border-bottom:1px solid #d1d9e0;color:#59636e;border-radius:6px 6px 0 0}
  .top b{color:#1f2328} .top span{border:1px solid #d1d9e0;border-radius:2em;padding:0 7px;font-size:12px;margin-left:4px} .body{padding:4px 16px 12px}
  h2{font-size:21px;border-bottom:1px solid #d1d9e0;padding-bottom:6px;margin:12px 0} code{background:#818b981f;border-radius:6px;padding:.2em .4em;font:85% ui-monospace,"Liberation Mono",monospace}
  table{border-collapse:collapse;margin:0 0 12px} th,td{border:1px solid #d1d9e0;padding:6px 10px} ul{list-style:none;padding-left:4px;margin:8px 0} li{margin:4px 0} summary{margin:8px 0} p{margin:10px 0}
  a{color:#0969da;text-decoration:none} img{display:block} .check{display:flex;align-items:center;gap:10px;padding:12px 16px} .check i{width:18px;height:18px;border-radius:50%;color:#fff;font:700 12px/18px sans-serif;text-align:center} .check span{color:#59636e}`;

async function render(markdown, image) {
  const response = await fetch("https://api.github.com/markdown", {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "eyeshine-website" },
    body: JSON.stringify({ text: markdown, mode: "gfm" }),
  });
  if (!response.ok) throw new Error(`GitHub Markdown API: HTTP ${response.status}`);
  let html = await response.text();
  for (const kind of ["baseline", "actual", "diff"])
    html = html.replace(
      new RegExp(`<img[^>]*alt="${kind}"[^>]*>`),
      () => `<img src="${image(kind)}" width="250" alt="${kind}">`,
    );
  return html;
}

/** `from`: leaves out what the first comment says before the first element with that text. */
async function prShot(file, pr, { status = false, from } = {}) {
  const boxes = [];
  for (const comment of pr.comments)
    boxes.push(
      `<div class="box"><div class="top"><b>github-actions</b> <span>bot</span> commented</div><div class="body">${await render(comment.body, pr.image)}</div></div>`,
    );
  if (status) {
    const { state, context, description } = pr.status();
    const ok = state === "success";
    boxes.push(
      `<div class="box check"><i style="background:${ok ? "#1a7f37" : "#d1242f"}">${ok ? "✓" : "✕"}</i><b>${context}</b><span>${description}</span></div>`,
    );
  }
  const page = await browser.newPage({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 1.5 });
  await page.setContent(
    `<!doctype html><meta charset="utf-8"><style>${CSS}</style><main>${boxes.join("")}</main>`,
  );
  if (from)
    await page.evaluate((text) => {
      const body = document.querySelector(".body");
      const start = [...body.querySelectorAll("p, ul")].find((el) => el.textContent.trim().startsWith(text));
      const rest = [start];
      while (rest.at(-1).nextElementSibling) rest.push(rest.at(-1).nextElementSibling);
      body.replaceChildren("⋯", ...rest);
    }, from);
  await page.locator("main").screenshot({ path: join(assets, "shots", `${file}.png`) });
  await page.close();
}

const rescued = await pullRequest("rescued");
await prShot("pr-pending", rescued, { status: true });
console.log((await rescued.tick("approve")).trim());
await prShot("pr-approved", rescued, { status: true });
rescued.close();
const first = await pullRequest("first-ci-run");
await prShot("pr-first-run", first);
console.log((await first.tick("update")).trim());
await prShot("pr-accepted", first, { from: "Approve and make it" });
first.close();
const unanswered = await pullRequest("unanswered", "--questions-url", "https://github.com/whisker/cafe");
await prShot("pr-questions", unanswered);
unanswered.close();
await browser.close();
