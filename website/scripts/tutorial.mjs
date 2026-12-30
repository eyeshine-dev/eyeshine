// Runs the tutorial from an empty directory, exactly as the pages tell it, against the packed eyeshine package.
//
//   node scripts/tutorial.mjs                      both runners; fails when a step or its output differs from the pages
//   node scripts/tutorial.mjs playwright           one runner
//   node scripts/tutorial.mjs --record             rewrites tutorial/outputs with what the steps print
//   node scripts/tutorial.mjs --published          installs eyeshine from npm, like the reader, instead of packing this one
//   options: --keep <dir>                          keeps the project and the runs marked `keep` there (screenshots.mjs)
//
// The AI steps talk to http://localhost:11434 like the reader's configuration does. A stand-in answers there with the
// recorded texts of tutorial/ai-answers.json, so CI needs no model. To record real answers, delete the ones to ask again
// from that file and point the script to a vision model:
//   TUTORIAL_AI_URL=<OpenAI-compatible base URL> TUTORIAL_AI_MODEL=<model> [TUTORIAL_AI_KEY=<key>] … --record
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { commands, edits, files, RUNNERS, steps } from "../tutorial/steps.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const tutorialDir = join(here, "../tutorial");
const packageDir = join(here, "../../packages/eyeshine");
const answersFile = join(tutorialDir, "ai-answers.json");
const args = process.argv.slice(2);
const record = args.includes("--record");
const published = args.includes("--published");
const keepDir = args.includes("--keep") ? args[args.indexOf("--keep") + 1] : undefined;
const selected = Object.keys(RUNNERS).filter((r) => args.includes(r));
const runners = selected.length > 0 ? selected : Object.keys(RUNNERS);
const live = process.env.TUTORIAL_AI_URL;

const forRunner = (entry, runner) =>
  entry !== null && typeof entry === "object" && runner in entry ? entry[runner] : entry;
const isRunnerSpecific = (entry) => Object.keys(RUNNERS).some((r) => typeof entry === "object" && r in entry);

/** Output of a command as the pages show it: eyeshine's own lines, without machine paths. */
function clean(output, dir) {
  const lines = output.replaceAll(dir, "~/cat-cafe").split("\n");
  const own = lines.findIndex((l) => l.startsWith("eyeshine:"));
  const last = lines.findIndex((l) => l.startsWith("Run: "));
  const block = own < 0 ? lines.filter((l) => !l.startsWith("npm notice")) : lines.slice(own, last + 1);
  return `${block.join("\n").trim()}\n`;
}

/** Numbers (pixels, confidence, run ids) depend on the machine's fonts and the date: they are not compared. */
const comparable = (text) => text.replace(/[0-9a-f]*\d[0-9a-f.,-]*/g, "#");

const answers = existsSync(answersFile) ? JSON.parse(readFileSync(answersFile, "utf8")) : {};
let current;
/** Questions received since the last command started. */
let asks = 0;
const server = createServer((req, res) => {
  let body = "";
  asks += 1;
  req.on("data", (chunk) => {
    body += chunk;
  });
  req.on("end", async () => {
    let content = JSON.stringify(answers[current] ?? {});
    if (live && record && current && !(current in answers)) {
      const response = await fetch(`${live}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${process.env.TUTORIAL_AI_KEY ?? ""}`,
        },
        body: JSON.stringify({ ...JSON.parse(body), model: process.env.TUTORIAL_AI_MODEL }),
      });
      content = (await response.json()).choices[0].message.content;
      answers[current] = JSON.parse(content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1));
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }));
  });
});

/** Runs a shell command without blocking the stand-in model, which lives in this process. */
function shell(command, cwd, ci = "") {
  const env = { ...process.env, EYESHINE_REVIEWER: "ana", CI: ci, GITHUB_ACTIONS: ci, FORCE_COLOR: "0" };
  return new Promise((done) => {
    const child = spawn(command, { cwd, env, shell: true });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => done({ code, output }));
  });
}

function fail(message, output = "") {
  console.error(`✗ ${message}\n${output}`);
  process.exitCode = 1;
}

const packDir = mkdtempSync(join(tmpdir(), "eyeshine-pack-"));
const pack = published
  ? undefined
  : spawnSync("npm", ["pack", "--pack-destination", packDir], { cwd: packageDir, encoding: "utf8" });
const tarball = pack && join(packDir, pack.stdout.trim().split("\n").at(-1));

/**
 * Errors that VS Code would underline in the project's TypeScript files: there is no tsconfig.json, so these are the
 * options it assumes. The tests can run perfectly and still show red in the reader's editor.
 */
const tsc = join(here, "../../node_modules/.bin/tsc");
const EDITOR =
  "--noEmit --skipLibCheck --module preserve --moduleResolution bundler --target es2024 --strictNullChecks --strictFunctionTypes";
async function editorErrors(dir) {
  const sources = readdirSync(dir, { recursive: true }).filter(
    (f) => f.endsWith(".ts") && !f.includes("node_modules"),
  );
  if (sources.length === 0) return "";
  const { code, output } = await shell(
    `"${tsc}" ${EDITOR} --ignoreConfig ${sources.map((f) => `"${f}"`).join(" ")}`,
    dir,
  );
  return code === 0 ? "" : output;
}

async function runTutorial(runner) {
  const dir = join(mkdtempSync(join(tmpdir(), `eyeshine-tutorial-${runner}-`)), "cat-cafe");
  mkdirSync(dir);
  const outputs = join(tutorialDir, "outputs", runner);
  const command = forRunner(commands.install, runner);
  const install = published ? command : command.replace("--save-dev eyeshine", `--save-dev ${tarball}`);
  for (const command of ["npm init -y", ...install.split("\n")]) {
    const { code, output } = await shell(command, dir);
    if (code !== 0) return fail(`${runner}: ${command}`, output);
  }
  for (const [i, step] of steps.entries()) {
    const label = `${runner}, page ${step.page}, step ${i + 1}`;
    for (const id of step.write ?? []) {
      const file = isRunnerSpecific(files[id]) ? files[id][runner] : files[id];
      if (file === undefined) continue;
      mkdirSync(dirname(join(dir, file.name)), { recursive: true });
      writeFileSync(join(dir, file.name), file.code);
    }
    if (step.edit) {
      const { file, from, to } = forRunner(edits[step.edit], runner);
      const text = readFileSync(join(dir, file), "utf8");
      if (text.split(from).length !== 2)
        return fail(`${label}: edit "${step.edit}" does not apply to ${file}`);
      writeFileSync(join(dir, file), text.replace(from, to));
    }
    if (step.write || step.edit) {
      const errors = await editorErrors(dir);
      if (errors) return fail(`${label}: an editor would show errors in the project`, errors);
    }
    if (!step.run) continue;
    if (step.wait) await new Promise((done) => setTimeout(done, step.wait));
    if (step.elsewhere) {
      const baselines = join(dir, "eyeshine/baselines");
      for (const name of readdirSync(baselines))
        renameSync(join(baselines, name), join(baselines, `${name}-elsewhere`));
    }
    current = step.ai;
    const command = forRunner(commands[step.run], runner);
    let run = command;
    if (step.download) {
      // What the action uploads (action.yml), in a folder of its own instead of the one of this computer.
      const downloads = join(dirname(dir), "Downloads");
      const zip = "python3 -m zipfile -c eyeshine-report-questions.zip questions/*.json";
      const { code, output } = await shell(
        `npx eyeshine record --export "${downloads}/questions" && cd "${downloads}" && ${zip}`,
        dir,
      );
      if (code !== 0) return fail(`${label}: the questions could not be downloaded`, output);
      run = command.replace("~/Downloads", downloads);
    }
    asks = 0;
    const { output } = await shell(run, dir, step.ci ? "true" : "");
    if (step.ci && asks > 0) return fail(`${label}: CI asked the model`, output);
    const text = clean(output, dir);
    if (step.expect) {
      if (!existsSync(join(dir, ".eyeshine/latest.json")))
        return fail(`${label}: "${command}" recorded no run`, output);
      const latest = JSON.parse(readFileSync(join(dir, ".eyeshine/latest.json"), "utf8"));
      const manifest = JSON.parse(readFileSync(join(dir, ".eyeshine", latest.manifest), "utf8"));
      const status = manifest.checks.map((c) => c.status).join(", ");
      if (status !== step.expect) return fail(`${label}: expected ${step.expect}, got ${status}`, output);
      if (step.keep && keepDir) {
        const target = join(keepDir, runner, step.keep);
        rmSync(target, { recursive: true, force: true });
        cpSync(dir, target, { recursive: true, filter: (path) => !path.includes("node_modules") });
      }
    }
    if (step.out) {
      const file = join(outputs, `${step.out}.txt`);
      if (record) {
        mkdirSync(outputs, { recursive: true });
        writeFileSync(file, text);
      } else if (comparable(readFileSync(file, "utf8")) !== comparable(text)) {
        return fail(
          `${label}: the output of "${command}" is not the one on the page (--record updates it)`,
          text,
        );
      }
    }
    console.log(`✓ ${label}: ${command}${step.expect ? ` → ${step.expect}` : ""}`);
  }
  rmSync(dirname(dir), { recursive: true, force: true });
}

await new Promise((done) => server.listen(11434, "127.0.0.1", done));
try {
  for (const runner of runners) await runTutorial(runner);
  if (record && live) writeFileSync(answersFile, `${JSON.stringify(answers, null, 2)}\n`);
} finally {
  server.close();
  server.closeAllConnections();
}
rmSync(packDir, { recursive: true, force: true });
if (!process.exitCode) console.log(`✓ tutorial (${runners.join(", ")})`);
