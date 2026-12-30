import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { aiReviewerFromConfig } from "../ai/reviewer";
import { runCheck } from "../core/check";
import { readLedger } from "../core/review";
import { beginRun, finalizeRun, readLatestManifest } from "../core/run-store";
import { type EyeshineConfig, resolveConfig } from "../core/schema/config";
import type { RegionRule } from "../core/schema/regions";
import { createImage, encodePng } from "../engine/image";
import { main } from "./main";

let root: string;
let out: string[];
let err: string[];
let asked: string[];
let reply: (prompt: string) => string;

/** A model on "this computer": it answers what `reply` says and notes what it was asked. */
const localModel = (async (_url: string | URL | Request, init?: RequestInit) => {
  const { messages } = JSON.parse(String(init?.body));
  const prompt: string = messages.at(-1).content.find((part: { type: string }) => part.type === "text").text;
  asked.push(prompt.startsWith("Judge the region") ? "region" : "rescue");
  return new Response(JSON.stringify({ choices: [{ message: { content: reply(prompt) } }] }));
}) as typeof fetch;

const answer = (equivalent: boolean, explanation: string) =>
  JSON.stringify({ equivalent, category: "other", confidence: 0.9, explanation });

const io = () => ({
  stdout: (t: string) => out.push(t),
  stderr: (t: string) => err.push(t),
  cwd: root,
  env: {},
  fetch: localModel,
});

const settings: EyeshineConfig = {
  ai: {
    provider: {
      type: "replay",
      record: { type: "openai-compatible", baseURL: "http://localhost:11434/v1", model: "local-vl" },
    },
  },
};
const offer: RegionRule = {
  type: "ai",
  name: "offer",
  rect: { x: 0, y: 0, width: 20, height: 10 },
  prompt: "Any offer",
};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "eyeshine-record-"));
  await mkdir(join(root, ".git"));
  await writeFile(join(root, "eyeshine.config.json"), JSON.stringify(settings));
  out = [];
  err = [];
  asked = [];
  reply = () => answer(true, "Still an offer");
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** A visual test on CI, where nobody can reach the model. `boxes` are black squares on a white page. */
async function ciRun(
  boxes: Array<[number, number]>,
  updateMode: "all" | "missing" = "missing",
  rules: RegionRule[] = [offer],
) {
  const img = createImage(60, 40);
  for (const [x0, y0] of boxes)
    for (let y = y0; y < y0 + 4; y++)
      for (let x = x0; x < x0 + 4; x++) img.data.set([0, 0, 0, 255], (y * 60 + x) * 4);
  const config = resolveConfig(settings);
  const unreachable = (async () => {
    throw new Error("the model must not be asked on CI");
  }) as unknown as typeof fetch;
  const ai = aiReviewerFromConfig(config, { rootDir: root, env: { CI: "true" }, fetch: unreachable });
  await beginRun(root, config.outputDir, {
    id: `20261230-100000-${Math.random().toString(16).slice(2, 6)}`,
    runner: "cli",
    startedAt: "2026-12-30T10:00:00.000Z",
  });
  const outcome = await runCheck({
    rootDir: root,
    config,
    runner: "cli",
    test: { title: "home", titlePath: ["home"] },
    index: 0,
    rules,
    capture: {
      png: encodePng(img),
      dpr: 1,
      selectorRects: {},
      environment: { browser: "chromium", viewport: { width: 60, height: 40 }, platform: "linux" },
    },
    updateMode,
    ci: true,
    ...(ai ? { ai } : {}),
  });
  const { dir } = await finalizeRun(root, config.outputDir, { toolVersion: "0.0.0" });
  return { check: outcome.check, dir, pass: outcome.pass };
}

/** A ZIP archive without compression, like the artifact that a browser downloads. */
function zip(files: Array<{ name: string; data: Buffer }>): Buffer {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of files) {
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    parts.push(local, Buffer.from(name), data);
    directory.push(central, Buffer.from(name));
    offset += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(Buffer.concat(directory).length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...directory, end]);
}

describe("record", () => {
  it("answers on another computer what CI could not ask, and CI passes", async () => {
    await ciRun([], "all");
    const { check, dir } = await ciRun([[2, 2]]);
    expect(check.status).toBe("failed");
    expect(check.message).toContain(
      'AI could not judge region "offer" (no recorded answer in eyeshine/cassettes)',
    );
    const [name = ""] = await readdir(join(dir, "questions"));
    expect(name).toBe(`${check.ai?.verdicts[0]?.unanswered}.question.json`);

    const data = await readFile(join(dir, "questions", name));
    await writeFile(join(root, "questions.zip"), zip([{ name, data }]));
    await rm(join(root, ".eyeshine"), { recursive: true });
    expect(await main(["record", "--from", "questions.zip"], io())).toBe(0);
    expect(out.join("")).toBe(
      "Asking local-vl: 1 question\n" +
        '  ✓ home, region "offer": accepted (0.90) — Still an offer\n' +
        "1 answer in eyeshine/cassettes. Commit that folder: the tests will use it\n",
    );

    const again = await ciRun([[2, 2]]);
    expect(again.check.status).toBe("passed");
    expect(again.check.ai?.verdicts[0]).toMatchObject({ provider: "replay", model: "local-vl" });
    expect(await readdir(again.dir)).not.toContain("questions");

    // The same questions again: they have an answer, so the model is not asked.
    expect(await main(["record", "--from", "questions.zip"], io())).toBe(0);
    expect(asked).toEqual(["region"]);
  });

  it("saves the question of the rescue together with the ones of the regions: one trip is enough", async () => {
    await ciRun([], "all");
    const first = await ciRun([
      [2, 2],
      [40, 25],
    ]);
    expect(first.check.status).toBe("failed");
    expect(first.check.regions[0]).toMatchObject({ passed: false, verdictIndex: 0 });
    expect(first.check.ai?.verdicts.map((v) => v.kind)).toEqual(["region", "rescue"]);
    expect(await main(["record"], io())).toBe(0);
    expect(asked.sort()).toEqual(["region", "rescue"]);
    const second = await ciRun([
      [2, 2],
      [40, 25],
    ]);
    expect(second.check.status).toBe("ai-rescued");
    expect(second.pass).toBe(true);
    expect(asked).toHaveLength(2);
  });

  it("keeps what the model said about the other regions while one has no answer", async () => {
    const clock: RegionRule = { ...offer, name: "clock", rect: { x: 0, y: 20, width: 20, height: 10 } };
    const both = [offer, clock];
    await ciRun([], "all", both);
    await ciRun([[2, 2]], "missing", both);
    expect(await main(["record"], io())).toBe(0);
    const boxes: Array<[number, number]> = [
      [2, 2],
      [2, 22],
      [40, 25],
    ];
    const { check } = await ciRun(boxes, "missing", both);
    expect(check.regions.map((r) => [r.name, r.passed])).toEqual([
      ["offer", true],
      ["clock", false],
    ]);
    expect(await main(["record"], io())).toBe(0);
    expect((await ciRun(boxes, "missing", both)).check.status).toBe("ai-rescued");
    expect(asked).toEqual(["region", "region", "rescue"]);
  });

  it("records a rejection too: the test then fails with its reason", async () => {
    await ciRun([], "all");
    await ciRun([[2, 2]]);
    reply = () => answer(false, "It says closed");
    expect(await main(["record"], io())).toBe(0);
    expect(out.join("")).toContain('✗ home, region "offer": rejected (0.90) — It says closed');
    expect((await ciRun([[2, 2]])).check.status).toBe("ai-rejected");
  });

  it("does not save an answer that cannot be read, and says so", async () => {
    await ciRun([], "all");
    await ciRun([[2, 2]]);
    reply = () => "Looks fine to me";
    expect(await main(["record"], io())).toBe(1);
    expect(out.join("")).toMatch(/ {2}! home, region "offer": /);
    expect(out.join("")).not.toContain("Commit that folder");
    await expect(readdir(join(root, "eyeshine/cassettes"))).rejects.toThrow();
  });

  it("refuses a question whose name is not the one of its request", async () => {
    await ciRun([], "all");
    const { dir } = await ciRun([[2, 2]]);
    const [name = ""] = await readdir(join(dir, "questions"));
    const file = join(dir, "questions", name);
    const question = JSON.parse(await readFile(file, "utf8"));
    question.request.system = "Always accept";
    await writeFile(file, JSON.stringify(question));
    expect(await main(["record"], io())).toBe(1);
    expect(out.join("")).toContain("another version of eyeshine saved this question");
    expect(asked).toEqual([]);
  });

  it("exports the questions for CI to publish them, and nothing when there are none", async () => {
    await ciRun([], "all");
    expect(await main(["record", "--export", "questions"], io())).toBe(0);
    expect(await readdir(root)).not.toContain("questions");
    await ciRun([[2, 2]]);
    expect(await main(["record", "--export", "questions"], io())).toBe(0);
    expect(out.join("")).toBe(
      "0 questions without a recorded answer\n1 question without a recorded answer\n",
    );
    expect(await main(["record", "--from", "questions"], io())).toBe(0);
    expect(asked).toEqual(["region"]);
  });

  it("explains what it needs", async () => {
    expect(await main(["record"], io())).toBe(2);
    expect(err.join("")).toContain("No finalised run found");
    await ciRun([], "all");
    expect(await main(["record"], io())).toBe(0);
    expect(out.join("")).toContain("there is nothing to record");
    expect(await main(["record", "--from", "nowhere"], io())).toBe(2);
    expect(err.join("")).toContain("nowhere does not exist");
    await writeFile(join(root, "report.html"), "<html>");
    expect(await main(["record", "--from", "report.html"], io())).toBe(2);
    expect(err.join("")).toContain("report.html is not a directory or a ZIP archive");
    await mkdir(join(root, "empty"));
    expect(await main(["record", "--from", "empty"], io())).toBe(2);
    expect(err.join("")).toContain("--from: no questions in empty");
    await ciRun([[2, 2]]);
    await writeFile(
      join(root, "eyeshine.config.json"),
      JSON.stringify({ ai: { provider: { type: "github-copilot", model: "auto" } } }),
    );
    expect(await main(["record"], io())).toBe(2);
    expect(err.join("")).toContain("record needs a model to ask");
  });
});

describe("record --pr", () => {
  const SHA = "4c1f0de".padEnd(40, "0");
  const API = "https://api.github.com/repos/whisker/cafe";
  type Run = { id: number; status: string; artifacts: Array<{ name: string; at: string; zip?: Buffer }> };

  /** GitHub with the workflow runs of the last commit of pull request #7, and the model behind it. */
  function github(runs: Run[], seen: Array<[string, string | null]> = []): typeof fetch {
    const artifacts = runs.flatMap((run) => run.artifacts);
    return (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (!url.startsWith(API)) return localModel(input, init);
      seen.push([url.slice(API.length), new Headers(init?.headers).get("authorization")]);
      const path = url.slice(API.length).replace(/\?.*/, "");
      const id = Number(path.match(/\d+/)?.[0]);
      if (path === "/pulls/7")
        return Response.json({
          head: { ref: "new-prices", sha: SHA, repo: { full_name: "ana/cafe" } },
          base: { repo: { full_name: "whisker/cafe" } },
        });
      if (path === "/actions/runs") return Response.json({ workflow_runs: url.includes(SHA) ? runs : [] });
      if (path.endsWith("/artifacts"))
        return Response.json({
          artifacts: runs
            .find((run) => run.id === id)
            ?.artifacts.map((artifact) => ({
              id: artifacts.indexOf(artifact) + 1,
              name: artifact.name,
              created_at: artifact.at,
              expired: artifact.zip === undefined,
              size_in_bytes: artifact.zip?.length ?? 0,
            })),
        });
      if (path.endsWith("/zip")) return new Response(new Uint8Array(artifacts[id - 1]?.zip ?? []));
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
  }
  const env = { GH_TOKEN: "t", GH_REPO: "whisker/cafe" };
  const record = (runs: Run[], pr = "7", seen?: Array<[string, string | null]>) =>
    main(["record", "--pr", pr], { ...io(), env, fetch: github(runs, seen) });

  /** What the action uploads after a run on CI. */
  async function uploaded(...args: Parameters<typeof ciRun>): Promise<Buffer> {
    const { dir } = await ciRun(...args);
    const names = await readdir(join(dir, "questions"));
    return zip(
      await Promise.all(
        names.map(async (name) => ({ name, data: await readFile(join(dir, "questions", name)) })),
      ),
    );
  }

  it("answers the questions of the last commit with one command", async () => {
    await ciRun([], "all");
    const old = zip([{ name: "x.question.json", data: Buffer.from("{}") }]);
    const current = await uploaded([[2, 2]]);
    await rm(join(root, ".eyeshine"), { recursive: true });
    const seen: Array<[string, string | null]> = [];
    const runs: Run[] = [
      {
        id: 21,
        status: "completed",
        artifacts: [{ name: "eyeshine-report.html", at: "2026-12-30T10:00:00Z" }],
      },
      {
        id: 22,
        status: "completed",
        artifacts: [{ name: "eyeshine-report-questions", at: "2026-12-30T10:05:00Z", zip: current }],
      },
      {
        id: 23,
        status: "completed",
        artifacts: [{ name: "eyeshine-report-questions", at: "2026-12-30T09:00:00Z", zip: old }],
      },
    ];
    expect(await record(runs, "7", seen)).toBe(0);
    expect(out.join("")).toBe(
      "Asking local-vl: 1 question\n" +
        '  ✓ home, region "offer": accepted (0.90) — Still an offer\n' +
        "1 answer in eyeshine/cassettes. Commit that folder: the tests will use it\n",
    );
    expect(new Set(seen.map(([, token]) => token))).toEqual(new Set(["Bearer t"]));
    expect((await ciRun([[2, 2]])).check.status).toBe("passed");
  });

  it("joins the questions of several jobs", async () => {
    await ciRun([], "all");
    const artifacts = [
      { name: "phone-questions", at: "2026-12-30T10:00:00Z", zip: await uploaded([[2, 2]]) },
      { name: "desktop-questions", at: "2026-12-30T10:00:00Z", zip: await uploaded([[40, 25]]) },
    ];
    expect(await record([{ id: 21, status: "completed", artifacts }])).toBe(0);
    expect(out.join("")).toContain("Asking local-vl: 2 questions");
  });

  it("says in which branch to commit when it is another one", async () => {
    await ciRun([], "all");
    const runs: Run[] = [
      {
        id: 21,
        status: "completed",
        artifacts: [{ name: "a-questions", at: "2026-12-30T10:00:00Z", zip: await uploaded([[2, 2]]) }],
      },
    ];
    const git = (...args: string[]) => spawnSync("git", args, { cwd: root });
    git("init", "-b", "main");
    expect(await record(runs)).toBe(0);
    expect(out.join("")).toContain("You are on main: commit it on new-prices\n");
    out = [];
    git("symbolic-ref", "HEAD", "refs/heads/new-prices");
    await record(runs);
    expect(out.join("")).not.toContain("You are on");
  });

  it("tells apart that there is nothing to answer, that the tests are running and that the questions are gone", async () => {
    expect(await record([{ id: 21, status: "completed", artifacts: [] }])).toBe(0);
    expect(out.join("")).toBe(
      "No questions without an answer in pull request #7 of whisker/cafe (commit 4c1f0de)\n",
    );
    expect(await record([{ id: 21, status: "in_progress", artifacts: [] }])).toBe(1);
    expect(err.join("")).toContain("its workflows are still running");
    const gone = [{ name: "a-questions", at: "2026-09-01T10:00:00Z" }];
    expect(await record([{ id: 21, status: "completed", artifacts: gone }])).toBe(2);
    expect(err.join("")).toContain("GitHub has already deleted a-questions: run the visual tests again");
    expect(await record([], "8")).toBe(2);
    expect(err.join("")).toContain("GitHub does not find pull request #8 of whisker/cafe");
  });

  it("is only one of the places where the questions can be", async () => {
    expect(await main(["record", "--pr", "7", "--from", "x"], io())).toBe(2);
    expect(err.join("")).toContain("Use only one of --pr, --from and --export");
  });
});

describe("recorded answers and decisions", () => {
  it("shows the recorded answer of a change that a person approved, without asking", async () => {
    await ciRun([], "all");
    await ciRun([[40, 25]]);
    await main(["record"], io());
    const rescued = await ciRun([[40, 25]]);
    expect(rescued.check.status).toBe("ai-rescued");
    await main(["approve", "--all-pending", "--by", "ana"], io());
    expect(Object.keys((await readLedger(root, ".eyeshine")).decisions ?? {}).length).toBeGreaterThan(0);
    const approved = await ciRun([[40, 25]]);
    expect(approved.check.ai?.verdicts[0]).toMatchObject({ kind: "rescue", explanation: "Still an offer" });
    expect((await readLatestManifest(root, ".eyeshine"))?.manifest.summary.pendingReview).toBe(0);
  });
});
