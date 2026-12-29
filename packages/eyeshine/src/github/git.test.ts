import { describe, expect, it } from "vitest";
import type { GitHubContext } from "../cli/github";
import {
  blobShaAt,
  commitBaselines,
  dispatchWorkflow,
  findOpenPullRequest,
  getPullRequestBranch,
  isSafeBaselinePath,
} from "./git";

const ctx: GitHubContext = {
  token: "t",
  repository: "acme/shop",
  apiUrl: "https://api.github.com",
  pullRequest: 7,
};
const SHA = "0123456789abcdef0123456789abcdef01234567";

interface Call {
  method: string;
  path: string;
  body?: Record<string, unknown>;
  headers: Headers;
}

function fake(routes: Record<string, () => { status?: number; json?: unknown }>) {
  const calls: Call[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const path = String(url).replace("https://api.github.com/repos/acme/shop", "");
    calls.push({
      method,
      path,
      headers: new Headers(init?.headers),
      ...(init?.body !== undefined ? { body: JSON.parse(String(init.body)) as Record<string, unknown> } : {}),
    });
    const answer = routes[`${method} ${path}`]?.() ?? { status: 404, json: { message: "Not Found" } };
    return new Response(answer.json === undefined ? null : JSON.stringify(answer.json), {
      status: answer.status ?? 200,
    });
  }) as typeof fetch;
  return { fn, calls };
}

describe("getPullRequestBranch", () => {
  it("reads the head branch and the repositories", async () => {
    const gh = fake({
      "GET /pulls/7": () => ({
        json: {
          head: { ref: "feat/x", sha: SHA, repo: { full_name: "ana/shop" } },
          base: { repo: { full_name: "acme/shop" } },
        },
      }),
    });
    expect(await getPullRequestBranch(ctx, gh.fn)).toEqual({
      headRef: "feat/x",
      headSha: SHA,
      headRepo: "ana/shop",
      baseRepo: "acme/shop",
    });
    const deleted = fake({
      "GET /pulls/7": () => ({
        json: { head: { ref: "x", sha: SHA, repo: null }, base: { repo: { full_name: "acme/shop" } } },
      }),
    });
    expect((await getPullRequestBranch(ctx, deleted.fn)).headRepo).toBe("");
    const bad = fake({ "GET /pulls/7": () => ({ json: { head: { ref: 1 } } }) });
    await expect(getPullRequestBranch(ctx, bad.fn)).rejects.toThrow("Unexpected pull request payload");
    await expect(getPullRequestBranch({ ...ctx, pullRequest: null })).rejects.toThrow(
      "getPullRequestBranch needs a pull request number",
    );
  });
});

describe("blobShaAt", () => {
  it("finds the blob of a file at a commit", async () => {
    const gh = fake({
      "GET /contents/pr-7/r%201/home/actual.png?ref=abc": () => ({ json: { type: "file", sha: "blob1" } }),
      "GET /contents/dir?ref=abc": () => ({ json: [{ type: "file" }] }),
    });
    expect(await blobShaAt(ctx, "abc", "pr-7/r 1/home/actual.png", gh.fn)).toBe("blob1");
    expect(gh.calls[0]?.headers.get("authorization")).toBe("Bearer t");
    await expect(blobShaAt(ctx, "abc", "dir", gh.fn)).rejects.toThrow("Not a file: dir");
    await expect(blobShaAt(ctx, "abc", "missing.png", gh.fn)).rejects.toThrow(
      "Not found: missing.png at abc",
    );
  });
});

describe("isSafeBaselinePath", () => {
  it("accepts baseline PNGs and nothing else", () => {
    expect(isSafeBaselinePath("eyeshine/baselines/chromium-1280x800@1x-linux/home--page.png")).toBe(true);
    for (const bad of [
      "/abs.png",
      "../x.png",
      "a/../x.png",
      "a//x.png",
      "./x.png",
      "x.jpg",
      ".github/workflows/x.png",
      ".git/hooks/x.png",
      "a b.png",
      `${"a".repeat(300)}.png`,
      "",
    ]) {
      expect(isSafeBaselinePath(bad)).toBe(false);
    }
  });
});

describe("commitBaselines", () => {
  const files = [
    { path: "eyeshine/baselines/fp/home.png", blobSha: "blob1" },
    { path: "eyeshine/baselines/fp/menu.png", blobSha: "blob2" },
  ];

  it("commits the blobs on top of the head and fast-forwards the branch", async () => {
    const gh = fake({
      [`GET /git/commits/${SHA}`]: () => ({ json: { tree: { sha: "tree0" } } }),
      "POST /git/trees": () => ({ status: 201, json: { sha: "tree1" } }),
      "POST /git/commits": () => ({ status: 201, json: { sha: "commit1" } }),
      "PATCH /git/refs/heads/feat/new%20ui": () => ({ json: { object: { sha: "commit1" } } }),
    });
    expect(await commitBaselines(ctx, "feat/new ui", SHA, files, "eyeshine: update 2 baselines", gh.fn)).toBe(
      "commit1",
    );
    expect(gh.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      `GET /git/commits/${SHA}`,
      "POST /git/trees",
      "POST /git/commits",
      "PATCH /git/refs/heads/feat/new%20ui",
    ]);
    expect(gh.calls[1]?.body).toEqual({
      base_tree: "tree0",
      tree: [
        { path: "eyeshine/baselines/fp/home.png", mode: "100644", type: "blob", sha: "blob1" },
        { path: "eyeshine/baselines/fp/menu.png", mode: "100644", type: "blob", sha: "blob2" },
      ],
    });
    expect(gh.calls[2]?.body).toEqual({
      message: "eyeshine: update 2 baselines",
      tree: "tree1",
      parents: [SHA],
    });
    expect(gh.calls[3]?.body).toEqual({ sha: "commit1", force: false });
  });

  it("refuses unsafe paths before any request and reports a moved branch", async () => {
    const gh = fake({});
    await expect(
      commitBaselines(ctx, "b", SHA, [{ path: ".github/workflows/evil.png", blobSha: "x" }], "m", gh.fn),
    ).rejects.toThrow("Unsafe baseline path: .github/workflows/evil.png");
    await expect(commitBaselines(ctx, "b", SHA, [], "m", gh.fn)).rejects.toThrow(
      "Between 1 and 100 baselines per commit",
    );
    expect(gh.calls).toEqual([]);
    const moved = fake({
      [`GET /git/commits/${SHA}`]: () => ({ json: { tree: { sha: "tree0" } } }),
      "POST /git/trees": () => ({ status: 201, json: { sha: "tree1" } }),
      "POST /git/commits": () => ({ status: 201, json: { sha: "commit1" } }),
      "PATCH /git/refs/heads/b": () => ({ status: 422, json: { message: "Update is not a fast forward" } }),
    });
    await expect(commitBaselines(ctx, "b", SHA, files, "m", moved.fn)).rejects.toThrow(
      "The pull request branch moved; run the command again",
    );
  });
});

describe("dispatchWorkflow", () => {
  it("starts a workflow on a branch", async () => {
    const gh = fake({ "POST /actions/workflows/visual.yml/dispatches": () => ({ status: 204 }) });
    await dispatchWorkflow(ctx, "visual.yml", "feat/x", { pr: "7" }, gh.fn);
    expect(gh.calls[0]?.body).toEqual({ ref: "feat/x", inputs: { pr: "7" } });
    await dispatchWorkflow(ctx, "visual.yml", "main", undefined, gh.fn);
    expect(gh.calls[1]?.body).toEqual({ ref: "main" });
    await expect(dispatchWorkflow(ctx, "other.yml", "main", undefined, gh.fn)).rejects.toThrow(
      "Cannot start workflow other.yml: it needs a workflow_dispatch trigger",
    );
  });
});

describe("findOpenPullRequest", () => {
  it("finds the single open pull request of a branch", async () => {
    const gh = fake({
      "GET /pulls?head=acme%3Afeat%2Fx&state=open&per_page=2": () => ({
        json: [{ number: 9, head: { sha: SHA } }],
      }),
      "GET /pulls?head=acme%3Agone&state=open&per_page=2": () => ({ json: [] }),
      "GET /pulls?head=acme%3Atwo&state=open&per_page=2": () => ({ json: [{ number: 1 }, { number: 2 }] }),
    });
    expect(await findOpenPullRequest(ctx, "feat/x", gh.fn)).toEqual({ number: 9, headSha: SHA });
    expect(await findOpenPullRequest(ctx, "gone", gh.fn)).toBeNull();
    expect(await findOpenPullRequest(ctx, "two", gh.fn)).toBeNull();
  });
});
