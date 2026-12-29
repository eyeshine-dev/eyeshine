import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCheck } from "../core/check";
import { readLedger } from "../core/review";
import { beginRun, finalizeRun, readLatestManifest, writeCheck } from "../core/run-store";
import { resolveConfig } from "../core/schema/config";
import type { CheckResult } from "../core/schema/manifest";
import { createImage, decodePng, encodePng } from "../engine/image";
import { encodeMetadata, type PrDecision } from "../github/metadata";
import { VERSION } from "../version";
import { main, USAGE } from "./main";

let root: string;
let out: string[];
let err: string[];
const io = () => ({
  stdout: (t: string) => out.push(t),
  stderr: (t: string) => err.push(t),
  cwd: root,
  env: {},
});

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "eyeshine-cli-"));
  await mkdir(join(root, ".git"));
  out = [];
  err = [];
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function png(name: string, dot?: [number, number]): Promise<string> {
  const img = createImage(20, 10);
  if (dot) img.data.set([0, 0, 0, 255], (dot[1] * 20 + dot[0]) * 4);
  await writeFile(join(root, name), encodePng(img));
  return name;
}

describe("general flags", () => {
  it("prints usage and version", async () => {
    expect(USAGE).toMatch(/compare/);
    expect(USAGE).toMatch(/report/);
    expect(USAGE).toMatch(/finalize/);
    expect(await main([], io())).toBe(2);
    expect(err.join("")).toContain(USAGE);
    expect(await main(["--help"], io())).toBe(0);
    expect(out.join("")).toContain(USAGE);
    out = [];
    expect(await main(["--version"], io())).toBe(0);
    expect(out.join("")).toBe(`${VERSION}\n`);
  });

  it("rejects unknown commands", async () => {
    expect(await main(["frobnicate"], io())).toBe(2);
    expect(err.join("")).toMatch(/^Unknown command: frobnicate\n/);
  });
});

describe("compare", () => {
  it("passes identical images", async () => {
    expect(await main(["compare", await png("a.png"), await png("b.png")], io())).toBe(0);
    expect(out.join("")).toBe("PASS identical\n");
  });

  it("fails different images and writes a diff", async () => {
    const code = await main(
      ["compare", await png("a.png"), await png("b.png", [3, 3]), "--diff", "out/diff.png"],
      io(),
    );
    expect(code).toBe(1);
    expect(out.join("")).toBe("FAIL different: 1 pixels differ (0.50%)\n");
    const diff = decodePng(new Uint8Array(await readFile(join(root, "out/diff.png"))));
    expect([diff.width, diff.height]).toEqual([20, 10]);
  });

  it("prints JSON and honours tolerances", async () => {
    const code = await main(
      ["compare", await png("a.png"), await png("b.png", [3, 3]), "--max-diff-ratio", "0.01", "--json"],
      io(),
    );
    expect(code).toBe(0);
    const result = JSON.parse(out.join(""));
    expect(result).toMatchObject({
      status: "equivalent",
      pass: true,
      width: 20,
      height: 10,
      diffPixels: 1,
      clusters: [{ pixelCount: 1 }],
    });
  });

  it("applies rect regions from a file", async () => {
    await writeFile(
      join(root, "regions.json"),
      JSON.stringify([{ type: "ignore", rect: { x: 0, y: 0, width: 5, height: 5 } }]),
    );
    const code = await main(
      ["compare", await png("a.png"), await png("b.png", [3, 3]), "--regions", "regions.json", "--json"],
      io(),
    );
    expect(code).toBe(0);
    expect(JSON.parse(out.join("")).regions[0]).toMatchObject({
      kind: "ignore",
      passed: true,
      diffPixels: 1,
    });
  });

  it("rejects selector regions, bad numbers and missing files", async () => {
    await writeFile(join(root, "sel.json"), JSON.stringify([{ type: "ignore", selector: ".x" }]));
    expect(
      await main(["compare", await png("a.png"), await png("b.png"), "--regions", "sel.json"], io()),
    ).toBe(2);
    expect(err.join("")).toContain("--regions: selector rules are not supported by compare");
    expect(await main(["compare", "a.png", "b.png", "--threshold", "abc"], io())).toBe(2);
    expect(await main(["compare", "a.png", "missing.png"], io())).toBe(2);
    expect(await main(["compare", "a.png"], io())).toBe(2);
  });
});

describe("report and finalize", () => {
  async function recordRun(): Promise<void> {
    await runCheck({
      rootDir: root,
      config: resolveConfig(),
      runner: "cli",
      test: { title: "home", titlePath: ["home"] },
      index: 0,
      rules: [],
      capture: {
        png: encodePng(createImage(20, 10)),
        dpr: 1,
        selectorRects: {},
        environment: { browser: "chromium", viewport: { width: 20, height: 10 }, platform: "linux" },
      },
      updateMode: "missing",
      ci: false,
    });
  }

  it("finalizes the current run", async () => {
    expect(await main(["finalize"], io())).toBe(2);
    expect(err.join("")).toContain("No current run to finalize");
    await recordRun();
    expect(await main(["finalize"], io())).toBe(0);
    expect(out.join("")).toMatch(/^eyeshine: 1 check — 1 new\n/);
  });

  it("writes the report of the latest or a given run", async () => {
    expect(await main(["report"], io())).toBe(2);
    expect(err.join("")).toContain("No finalised run found");
    await beginRun(root, ".eyeshine", {
      id: "20261214-100000-aaaa",
      runner: "cli",
      startedAt: "2026-12-14T10:00:00.000Z",
    });
    await recordRun();
    await finalizeRun(root, ".eyeshine", { toolVersion: VERSION });
    expect(existsSync(join(root, ".eyeshine/runs/20261214-100000-aaaa/report.html"))).toBe(true);
    expect(await main(["report"], io())).toBe(0);
    const file = out.join("").trim();
    expect(file).toBe(join(root, ".eyeshine/runs/20261214-100000-aaaa/report.html"));
    expect(existsSync(file)).toBe(true);
    out = [];
    expect(await main(["report", "--run", "20261214-100000-aaaa"], io())).toBe(0);
    expect(out.join("").trim()).toBe(file);
    out = [];
    expect(await main(["report", "--single-file", "out/report.html"], io())).toBe(0);
    expect(out.join("").trim()).toBe(join(root, "out/report.html"));
    expect(existsSync(join(root, "out/report.html"))).toBe(true);
    expect(await main(["report", "--run", "nope"], io())).toBe(2);
    err = [];
    expect(await main(["report", "--run", "../../etc"], io())).toBe(2);
    expect(err.join("")).toContain('--run: invalid run id "../../etc"');
  });
});

describe("eval", () => {
  it("needs a dataset and an AI configuration", async () => {
    expect(await main(["eval"], io())).toBe(2);
    expect(err.join("")).toContain("eval expects exactly 1 dataset file");
    err = [];
    expect(await main(["eval", "dataset.json"], io())).toBe(2);
    expect(err.join("")).toContain("eval needs an `ai` section");
    err = [];
    await writeFile(
      join(root, "eyeshine.config.json"),
      JSON.stringify({ ai: { provider: { type: "replay", cassetteDir: "c" } } }),
    );
    expect(await main(["eval", "dataset.json"], io())).toBe(2);
    expect(err.join("")).toContain("eval needs a live model");
    expect(await main(["eval", "dataset.json", "--runs", "0"], io())).toBe(2);
  });
});

describe("github", () => {
  async function finalisedRun(): Promise<void> {
    await beginRun(root, ".eyeshine", {
      id: "20261214-100000-bbbb",
      runner: "cli",
      startedAt: "2026-12-14T10:00:00.000Z",
    });
    await finalizeRun(root, ".eyeshine", { toolVersion: VERSION });
  }

  it("prints the summary outside GitHub Actions", async () => {
    expect(await main(["github"], io())).toBe(2);
    await finalisedRun();
    out = [];
    expect(await main(["github"], io())).toBe(0);
    expect(out.join("")).toBe("## eyeshine — ✅ no checks\n\nno checks\n");
  });

  it("writes the job summary, the review status and the sticky comment", async () => {
    await finalisedRun();
    const summaryFile = join(root, "summary.md");
    const event = join(root, "event.json");
    const sha = "a".repeat(40);
    await writeFile(event, JSON.stringify({ pull_request: { number: 5, head: { sha } } }));
    const calls: string[] = [];
    const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${String(url)}`);
      if ((init?.method ?? "GET") === "GET") return new Response("[]", { status: 200 });
      return new Response(JSON.stringify({ id: 1 }), { status: 201 });
    }) as typeof fetch;
    const env = {
      GITHUB_ACTIONS: "true",
      GITHUB_TOKEN: "t",
      GITHUB_REPOSITORY: "a/b",
      GITHUB_EVENT_PATH: event,
      GITHUB_STEP_SUMMARY: summaryFile,
    };
    const code = await main(["github", "--report-url", "https://ci/run"], { ...io(), env, fetch: fakeFetch });
    expect(code).toBe(0);
    expect(await readFile(summaryFile, "utf8")).toContain("[Open the full report](https://ci/run)");
    expect(calls).toEqual([
      "GET https://api.github.com/repos/a/b/issues/5/comments?per_page=100&page=1",
      `POST https://api.github.com/repos/a/b/statuses/${sha}`,
      "GET https://api.github.com/repos/a/b/issues/5/comments?per_page=100&page=1",
      "POST https://api.github.com/repos/a/b/issues/5/comments",
    ]);
    expect(out.join("")).toContain("Commit status eyeshine/review: success");
    expect(out.join("")).toContain("Pull request comment created (#1)");
    calls.length = 0;
    const decision = { checkId: "home", action: "approve", by: "ana", at: "2026-12-29T10:00:00.000Z" };
    const comment = {
      id: 1,
      user: { login: "github-actions[bot]" },
      body: `<!-- eyeshine:summary -->\n\n${encodeMetadata([{ ...decision, evidenceHash: "e".repeat(64) } as PrDecision])}`,
    };
    const decided = (async () => new Response(JSON.stringify([comment]), { status: 200 })) as typeof fetch;
    expect(await main(["github", "decisions"], { ...io(), env, fetch: decided })).toBe(0);
    expect((await readLedger(root, ".eyeshine")).decisions).toEqual([
      { ...decision, evidenceHash: "e".repeat(64) },
    ]);
    expect(await main(["github", "decisions"], { ...io(), env: {}, fetch: decided })).toBe(0);
    expect(out.join("")).toContain("No pull request: no decisions to fetch");
    const down = (async () => new Response("down", { status: 503 })) as typeof fetch;
    expect(await main(["github", "decisions"], { ...io(), env, fetch: down })).toBe(0);
    expect(err.join("")).toContain("The decisions of pull request #5 could not be fetched: GitHub API GET");
    expect(await main(["github", "--no-comment"], { ...io(), env, fetch: fakeFetch })).toBe(0);
    expect(calls.filter((c) => c.startsWith("POST"))).toEqual([
      `POST https://api.github.com/repos/a/b/statuses/${sha}`,
    ]);
    calls.length = 0;
    await writeFile(event, JSON.stringify({ pull_request: { number: 5 } }));
    expect(await main(["github"], { ...io(), env, fetch: fakeFetch })).toBe(0);
    expect(calls).toEqual([]);
    expect(err.join("")).toContain("No pull request head commit in the event payload");
  });

  describe("with a read-only token", () => {
    const sha = "a".repeat(40);
    const readOnly = (async (_url: string | URL | Request, init?: RequestInit) =>
      (init?.method ?? "GET") === "GET"
        ? new Response("[]", { status: 200 })
        : new Response('{"message":"Resource not accessible by integration"}', {
            status: 403,
          })) as typeof fetch;

    async function run(headRepo: string, check?: Partial<CheckResult>) {
      await beginRun(root, ".eyeshine", {
        id: "20261228-100000-cccc",
        runner: "cli",
        startedAt: "2026-12-28T10:00:00.000Z",
      });
      await writeCheck(root, ".eyeshine", {
        id: "home--page",
        name: "page",
        test: { title: "page", titlePath: ["home", "page"] },
        fingerprint: "fp",
        status: "passed",
        baseline: { source: "exact" },
        artifacts: {},
        regions: [],
        clusters: [],
        durationMs: 1,
        ...check,
      });
      await finalizeRun(root, ".eyeshine", { toolVersion: VERSION });
      const event = join(root, "event.json");
      await writeFile(
        event,
        JSON.stringify({
          pull_request: {
            number: 5,
            head: { sha, repo: { full_name: headRepo } },
            base: { repo: { full_name: "a/b" } },
          },
        }),
      );
      const env = {
        GITHUB_ACTIONS: "true",
        GITHUB_TOKEN: "t",
        GITHUB_REPOSITORY: "a/b",
        GITHUB_EVENT_PATH: event,
        GITHUB_STEP_SUMMARY: join(root, "summary.md"),
      };
      const code = await main(["github"], { ...io(), env, fetch: readOnly });
      return { code, summary: await readFile(env.GITHUB_STEP_SUMMARY, "utf8") };
    }

    it("reports a green fork in the job summary and succeeds", async () => {
      const { code, summary } = await run("eve/b");
      expect(code).toBe(0);
      expect(err.join("")).toBe("");
      expect(out.join("")).toContain("Pull request from a fork: GitHub gives it a read-only token");
      expect(summary).toContain("## eyeshine — ✅ all 1 passed");
      expect(summary).toContain("\n\n> Pull request from a fork");
      expect(out.join("")).not.toContain("this step fails");
    });

    it("fails a fork with changes awaiting review: no status could block the merge", async () => {
      const { code, summary } = await run("eve/b", {
        status: "ai-rescued",
        review: { required: true, evidenceHash: "h" },
      });
      expect(code).toBe(1);
      expect(summary).toContain("> 1 visual change(s) awaiting review: this step fails because");
      expect(out.join("")).toContain("eyeshine ui --from <artifact.zip>");
    });

    it("still reports a missing permission on pull requests of the repository itself", async () => {
      const { code } = await run("a/b");
      expect(code).toBe(2);
      expect(err.join("")).toContain(`GitHub API POST /repos/a/b/statuses/${sha}: HTTP 403`);
    });
  });

  it("handles review comments only on GitHub Actions", async () => {
    expect(await main(["github", "review"], { ...io(), env: {} })).toBe(2);
    expect(await main(["github", "merge"], { ...io(), env: {} })).toBe(2);
    const event = join(root, "comment.json");
    await writeFile(event, JSON.stringify({ action: "deleted" }));
    const env = {
      GITHUB_ACTIONS: "true",
      GITHUB_TOKEN: "t",
      GITHUB_REPOSITORY: "a/b",
      GITHUB_EVENT_PATH: event,
    };
    expect(await main(["github", "review"], { ...io(), env })).toBe(0);
    expect(out.join("")).toContain('Ignoring comment action "deleted"');
    // Edits go to the review-box handler.
    await writeFile(event, JSON.stringify({ action: "edited", issue: { number: 5, pull_request: {} } }));
    expect(await main(["github", "review"], { ...io(), env })).toBe(0);
    expect(out.join("")).toContain("The edit did not change the body");
  });
});

describe("approve / reject / update", () => {
  function rescued(id: string, status: CheckResult["status"] = "ai-rescued"): CheckResult {
    return {
      id,
      name: id,
      test: { title: id, titlePath: [id] },
      fingerprint: "chromium-linux",
      status,
      baseline: { source: "exact" },
      artifacts: { actual: `checks/${id}/actual.png` },
      regions: [],
      clusters: [],
      review: { required: status === "ai-rescued", evidenceHash: `ev-${id}` },
      durationMs: 1,
    };
  }

  async function runWith(checks: CheckResult[]): Promise<void> {
    await beginRun(root, ".eyeshine", {
      id: "20261214-110000-cccc",
      runner: "cli",
      startedAt: "2026-12-14T11:00:00.000Z",
    });
    for (const c of checks) {
      await writeCheck(root, ".eyeshine", c);
      await mkdir(join(root, ".eyeshine", "current", "checks", c.id), { recursive: true });
      await writeFile(
        join(root, ".eyeshine", "current", "checks", c.id, "actual.png"),
        encodePng(createImage(3, 2)),
      );
    }
    await finalizeRun(root, ".eyeshine", { toolVersion: VERSION });
  }

  it("approves pending reviews, records them and keeps them for the same evidence", async () => {
    await runWith([rescued("home"), rescued("menu"), rescued("book", "failed")]);
    const env = { EYESHINE_REVIEWER: "raul" };
    expect(await main(["approve", "--all-pending", "--reason", "date is dynamic"], { ...io(), env })).toBe(0);
    expect(out.join("")).toBe("approve: home\napprove: menu\nPending reviews: 0\n");
    const latest = await readLatestManifest(root, ".eyeshine");
    expect(latest?.manifest.checks.find((c) => c.id === "home")?.review?.decision).toMatchObject({
      action: "approve",
      by: "raul",
      reason: "date is dynamic",
      evidenceHash: "ev-home",
    });
    expect((await readLedger(root, ".eyeshine")).decisions).toHaveLength(2);
    // a new run with the same evidence keeps the approval
    await runWith([rescued("home")]);
    expect((await readLatestManifest(root, ".eyeshine"))?.manifest.summary.pendingReview).toBe(0);
    out = [];
    expect(await main(["approve", "--all-pending"], { ...io(), env })).toBe(0);
    expect(out.join("")).toBe("No pending reviews\n");
  });

  it("updates baselines from the run captures", async () => {
    await runWith([rescued("book", "failed")]);
    expect(await main(["update", "book", "--by", "raul"], io())).toBe(0);
    expect(out.join("")).toBe(
      "update: book → eyeshine/baselines/chromium-linux/book.png\nPending reviews: 0\n",
    );
    const png = decodePng(
      new Uint8Array(await readFile(join(root, "eyeshine/baselines/chromium-linux/book.png"))),
    );
    expect([png.width, png.height]).toEqual([3, 2]);
  });

  it("refuses invalid requests without writing anything", async () => {
    await runWith([rescued("home"), rescued("book", "failed")]);
    const env = { EYESHINE_REVIEWER: "raul" };
    expect(await main(["approve", "home", "book"], { ...io(), env })).toBe(2);
    expect(err.join("")).toContain('Cannot approve "book": its status is failed');
    expect((await readLedger(root, ".eyeshine")).decisions).toEqual([]);
    expect(await main(["approve", "nope"], { ...io(), env })).toBe(2);
    expect(await main(["approve"], { ...io(), env })).toBe(2);
    expect(await main(["update", "--all-pending"], { ...io(), env })).toBe(2);
    expect(await main(["approve", "home", "--all-pending"], { ...io(), env })).toBe(2);
    expect(await main(["reject", "home", "--run", "../x"], { ...io(), env })).toBe(2);
    expect((await readLatestManifest(root, ".eyeshine"))?.manifest.summary.pendingReview).toBe(1);
  });
});
