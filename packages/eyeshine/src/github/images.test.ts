import { describe, expect, it } from "vitest";
import type { GitHubContext } from "../cli/github";
import { MAX_FILE_BYTES, uploadImages } from "./images";

const ctx: GitHubContext = {
  token: "t",
  repository: "acme/shop",
  apiUrl: "https://api.github.com",
  pullRequest: 7,
};
const SERVER = "https://github.com/";

interface Call {
  method: string;
  path: string;
  body?: Record<string, unknown>;
}

/** Fake Git data API: one optional branch; counts blobs; can fail the ref update once with 422. */
function fakeGit(options: { branchSha?: string; failRefOnce?: boolean } = {}) {
  const calls: Call[] = [];
  let branchSha = options.branchSha;
  let failRef = options.failRefOnce === true;
  let blobs = 0;
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const path = String(url).replace("https://api.github.com/repos/acme/shop", "");
    const body =
      init?.body === undefined ? undefined : (JSON.parse(String(init.body)) as Record<string, unknown>);
    calls.push({ method, path, ...(body ? { body } : {}) });
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
    if (method === "GET" && path === "/git/ref/heads/eyeshine-images")
      return branchSha ? json({ object: { sha: branchSha } }) : json({ message: "Not Found" }, 404);
    if (method === "GET" && path.startsWith("/git/commits/"))
      return json({ tree: { sha: `tree-of-${path.slice(13)}` } });
    if (method === "POST" && path === "/git/blobs") return json({ sha: `blob${++blobs}` }, 201);
    if (method === "POST" && path === "/git/trees") return json({ sha: "newtree" }, 201);
    if (method === "POST" && path === "/git/commits") return json({ sha: "newcommit" }, 201);
    if (method === "PATCH" && path === "/git/refs/heads/eyeshine-images") {
      if (failRef) {
        failRef = false;
        branchSha = "moved";
        return json({ message: "Update is not a fast forward" }, 422);
      }
      return json({ object: { sha: "newcommit" } });
    }
    if (method === "POST" && path === "/git/refs") return json({ object: { sha: "newcommit" } }, 201);
    return json({ message: "Not Found" }, 404);
  }) as typeof fetch;
  return { fn, calls };
}

const png = (n: number) => new Uint8Array(n).fill(7);

describe("uploadImages", () => {
  it("adds the images to the branch in one commit and links them by commit sha", async () => {
    const git = fakeGit({ branchSha: "parent1" });
    const result = await uploadImages(
      ctx,
      "eyeshine-images",
      [
        { path: "pr-7/run1/home--page/baseline.png", content: png(3) },
        { path: "pr-7/run1/home--page/diff.png", content: png(2) },
      ],
      "eyeshine: images for PR #7",
      SERVER,
      git.fn,
    );
    expect(result).toEqual({
      commitSha: "newcommit",
      urls: {
        "pr-7/run1/home--page/baseline.png":
          "https://github.com/acme/shop/blob/newcommit/pr-7/run1/home--page/baseline.png?raw=true",
        "pr-7/run1/home--page/diff.png":
          "https://github.com/acme/shop/blob/newcommit/pr-7/run1/home--page/diff.png?raw=true",
      },
    });
    expect(git.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "GET /git/ref/heads/eyeshine-images",
      "GET /git/commits/parent1",
      "POST /git/blobs",
      "POST /git/blobs",
      "POST /git/trees",
      "POST /git/commits",
      "PATCH /git/refs/heads/eyeshine-images",
    ]);
    expect(git.calls[2]?.body).toEqual({
      content: Buffer.from(png(3)).toString("base64"),
      encoding: "base64",
    });
    expect(git.calls[4]?.body).toEqual({
      base_tree: "tree-of-parent1",
      tree: [
        { path: "pr-7/run1/home--page/baseline.png", mode: "100644", type: "blob", sha: "blob1" },
        { path: "pr-7/run1/home--page/diff.png", mode: "100644", type: "blob", sha: "blob2" },
      ],
    });
    expect(git.calls[5]?.body).toEqual({
      message: "eyeshine: images for PR #7",
      tree: "newtree",
      parents: ["parent1"],
    });
    expect(git.calls[6]?.body).toEqual({ sha: "newcommit", force: false });
  });

  it("creates the branch when it does not exist", async () => {
    const git = fakeGit();
    await uploadImages(
      ctx,
      "eyeshine-images",
      [{ path: "a.png", content: png(1) }],
      "m",
      "https://github.com",
      git.fn,
    );
    expect(git.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "GET /git/ref/heads/eyeshine-images",
      "POST /git/blobs",
      "POST /git/trees",
      "POST /git/commits",
      "POST /git/refs",
    ]);
    expect(git.calls[2]?.body).toEqual({
      tree: [{ path: "a.png", mode: "100644", type: "blob", sha: "blob1" }],
    });
    expect(git.calls[3]?.body).toMatchObject({ parents: [] });
    expect(git.calls[4]?.body).toEqual({ ref: "refs/heads/eyeshine-images", sha: "newcommit" });
  });

  it("retries once when another run moved the branch", async () => {
    const git = fakeGit({ branchSha: "parent1", failRefOnce: true });
    const result = await uploadImages(
      ctx,
      "eyeshine-images",
      [{ path: "a.png", content: png(1) }],
      "m",
      SERVER,
      git.fn,
    );
    expect(result.commitSha).toBe("newcommit");
    const refs = git.calls.filter((c) => c.path === "/git/ref/heads/eyeshine-images");
    expect(refs).toHaveLength(2);
    expect(git.calls.find((c) => c.path === "/git/commits/moved")).toBeDefined();
  });

  it("validates names and sizes before any request", async () => {
    const git = fakeGit({ branchSha: "p" });
    const one = [{ path: "a.png", content: png(1) }];
    await expect(uploadImages(ctx, "../main", one, "m", SERVER, git.fn)).rejects.toThrow(
      'Invalid branch name "../main"',
    );
    await expect(uploadImages(ctx, "a b", one, "m", SERVER, git.fn)).rejects.toThrow(TypeError);
    await expect(
      uploadImages(ctx, "img", [{ path: "x/../y.png", content: png(1) }], "m", SERVER, git.fn),
    ).rejects.toThrow('Invalid image path "x/../y.png"');
    await expect(
      uploadImages(ctx, "img", [{ path: "/abs.png", content: png(1) }], "m", SERVER, git.fn),
    ).rejects.toThrow('Invalid image path "/abs.png"');
    await expect(uploadImages(ctx, "img", [], "m", SERVER, git.fn)).rejects.toThrow(
      "Between 1 and 60 images per upload",
    );
    await expect(
      uploadImages(ctx, "img", [{ path: "big.png", content: png(MAX_FILE_BYTES + 1) }], "m", SERVER, git.fn),
    ).rejects.toThrow("Image too large: big.png");
    expect(git.calls).toEqual([]);
  });

  it("reports API errors", async () => {
    const failing = (async () => new Response("{}", { status: 403 })) as unknown as typeof fetch;
    await expect(
      uploadImages(ctx, "img", [{ path: "a.png", content: png(1) }], "m", SERVER, failing),
    ).rejects.toThrow("GitHub API GET /repos/acme/shop/git/ref/heads/img: HTTP 403");
  });
});
