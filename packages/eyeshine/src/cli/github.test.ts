import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { githubContextFromEnv, writeStepSummary } from "./github";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "eyeshine-gh-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const base = { GITHUB_ACTIONS: "true", GITHUB_TOKEN: "t0k", GITHUB_REPOSITORY: "acme/shop" };

describe("githubContextFromEnv", () => {
  it("reads the context and the pull request number", async () => {
    const event = join(dir, "event.json");
    await writeFile(event, JSON.stringify({ pull_request: { number: 42 } }));
    expect(
      await githubContextFromEnv({
        ...base,
        GITHUB_EVENT_PATH: event,
        GITHUB_API_URL: "https://ghe.example/api/v3/",
      }),
    ).toEqual({
      token: "t0k",
      repository: "acme/shop",
      apiUrl: "https://ghe.example/api/v3",
      pullRequest: 42,
    });
  });

  it("supports issue comments on pull requests, GH_TOKEN and the default API", async () => {
    const reader = async () => JSON.stringify({ issue: { number: 7, pull_request: { url: "x" } } });
    const ctx = await githubContextFromEnv(
      { GITHUB_ACTIONS: "true", GH_TOKEN: "gh", GITHUB_REPOSITORY: "a/b", GITHUB_EVENT_PATH: "/e.json" },
      reader,
    );
    expect(ctx).toEqual({ token: "gh", repository: "a/b", apiUrl: "https://api.github.com", pullRequest: 7 });
    const plainIssue = await githubContextFromEnv({ ...base, GITHUB_EVENT_PATH: "/e.json" }, async () =>
      JSON.stringify({ issue: { number: 7 } }),
    );
    expect(plainIssue?.pullRequest).toBeNull();
  });

  it("returns null outside GitHub Actions or without credentials, and tolerates bad events", async () => {
    expect(await githubContextFromEnv({ ...base, GITHUB_ACTIONS: undefined })).toBeNull();
    expect(await githubContextFromEnv({ ...base, GITHUB_TOKEN: undefined })).toBeNull();
    expect(await githubContextFromEnv({ ...base, GITHUB_REPOSITORY: undefined })).toBeNull();
    const broken = await githubContextFromEnv({ ...base, GITHUB_EVENT_PATH: "/nope.json" }, async () => {
      throw new Error("ENOENT");
    });
    expect(broken?.pullRequest).toBeNull();
    expect(
      (await githubContextFromEnv({ ...base, GITHUB_EVENT_PATH: "/e" }, async () => "{not json"))
        ?.pullRequest,
    ).toBeNull();
    expect((await githubContextFromEnv(base))?.pullRequest).toBeNull();
  });
});

describe("writeStepSummary", () => {
  it("appends to the summary file", async () => {
    const file = join(dir, "summary.md");
    await writeFile(file, "# before\n");
    expect(await writeStepSummary("## eyeshine", { GITHUB_STEP_SUMMARY: file })).toBe(true);
    expect(await writeStepSummary("second\n", { GITHUB_STEP_SUMMARY: file })).toBe(true);
    expect(await readFile(file, "utf8")).toBe("# before\n## eyeshine\nsecond\n");
    expect(await writeStepSummary("x", {})).toBe(false);
  });
});
