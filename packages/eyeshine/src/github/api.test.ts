import { describe, expect, it } from "vitest";
import type { GitHubContext } from "../cli/github";
import {
  addReaction,
  createComment,
  DEFAULT_BOT_LOGIN,
  findStickyComment,
  getPullRequest,
  updateComment,
} from "./api";

const ctx: GitHubContext = {
  token: "t0k",
  repository: "acme/shop",
  apiUrl: "https://api.github.com",
  pullRequest: 7,
};
const MARKER = "<!-- eyeshine:summary -->";
const SHA = "0123456789abcdef0123456789abcdef01234567";

interface Call {
  method: string;
  url: string;
  headers: Headers;
  body?: unknown;
}

function fakeGitHub(routes: Record<string, (call: Call) => { status?: number; json?: unknown } | undefined>) {
  const calls: Call[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? "GET",
      url: String(url),
      headers: new Headers(init?.headers),
      ...(init?.body !== undefined ? { body: JSON.parse(String(init.body)) } : {}),
    };
    calls.push(call);
    const key = `${call.method} ${call.url.replace("https://api.github.com", "")}`;
    const answer = routes[key]?.(call) ?? { status: 404, json: { message: "Not Found" } };
    const text = answer.json === undefined ? "" : JSON.stringify(answer.json);
    return new Response(text, { status: answer.status ?? 200 });
  }) as typeof fetch;
  return { fn, calls };
}

const comment = (id: number, login: string, body: string) => ({ id, body, user: { login } });
const page = (n: number) => `GET /repos/acme/shop/issues/7/comments?per_page=100&page=${n}`;

describe("findStickyComment", () => {
  it("only trusts comments written by the bot", async () => {
    const forged = comment(1, "mallory", `${MARKER}\nfake approvals`);
    const real = comment(2, "GitHub-Actions[bot]", `${MARKER}\nreal`);
    const gh = fakeGitHub({ [page(1)]: () => ({ json: [comment(0, "ana", "hi"), forged, real] }) });
    expect(await findStickyComment(ctx, MARKER, DEFAULT_BOT_LOGIN, gh.fn)).toEqual({
      id: 2,
      body: `${MARKER}\nreal`,
    });
    expect(gh.calls[0]?.headers.get("authorization")).toBe("Bearer t0k");
    expect(gh.calls[0]?.headers.get("x-github-api-version")).toBe("2022-11-28");
    const none = fakeGitHub({ [page(1)]: () => ({ json: [forged] }) });
    expect(await findStickyComment(ctx, MARKER, DEFAULT_BOT_LOGIN, none.fn)).toBeNull();
  });

  it("returns the comment of the latest run", async () => {
    const gh = fakeGitHub({
      [page(1)]: () => ({
        json: [1, 2, 3].map((id) => comment(id, id === 3 ? "mallory" : DEFAULT_BOT_LOGIN, `${MARKER} ${id}`)),
      }),
    });
    expect(await findStickyComment(ctx, MARKER, DEFAULT_BOT_LOGIN, gh.fn)).toEqual({
      id: 2,
      body: `${MARKER} 2`,
    });
  });

  it("pages until a short page", async () => {
    const full = Array.from({ length: 100 }, (_, i) => comment(i + 10, "ana", "x"));
    const gh = fakeGitHub({
      [page(1)]: () => ({ json: full }),
      [page(2)]: () => ({ json: [comment(500, "my-app[bot]", `a ${MARKER} b`)] }),
    });
    expect(await findStickyComment(ctx, MARKER, "my-app[bot]", gh.fn)).toEqual({
      id: 500,
      body: `a ${MARKER} b`,
    });
    const empty = fakeGitHub({ [page(1)]: () => ({ json: full }), [page(2)]: () => ({ json: [] }) });
    expect(await findStickyComment(ctx, MARKER, DEFAULT_BOT_LOGIN, empty.fn)).toBeNull();
    expect(empty.calls).toHaveLength(2);
  });

  it("needs a pull request and reports API errors", async () => {
    await expect(findStickyComment({ ...ctx, pullRequest: null }, MARKER, DEFAULT_BOT_LOGIN)).rejects.toThrow(
      "findStickyComment needs a pull request number",
    );
    const gh = fakeGitHub({ [page(1)]: () => ({ status: 403, json: {} }) });
    await expect(findStickyComment(ctx, MARKER, DEFAULT_BOT_LOGIN, gh.fn)).rejects.toThrow(
      "GitHub API GET /repos/acme/shop/issues/7/comments?per_page=100&page=1: HTTP 403",
    );
  });
});

describe("updateComment / createComment / addReaction", () => {
  it("writes comments", async () => {
    const gh = fakeGitHub({
      "PATCH /repos/acme/shop/issues/comments/2": () => ({ json: { id: 2 } }),
      "POST /repos/acme/shop/issues/7/comments": () => ({ status: 201, json: { id: 5 } }),
    });
    await updateComment(ctx, 2, "new body", gh.fn);
    expect(gh.calls[0]).toMatchObject({ method: "PATCH", body: { body: "new body" } });
    expect(gh.calls[0]?.headers.get("content-type")).toBe("application/json");
    expect(await createComment(ctx, "hello", gh.fn)).toBe(5);
    expect(gh.calls[1]?.body).toEqual({ body: "hello" });
  });

  it("adds reactions and swallows their errors", async () => {
    const gh = fakeGitHub({
      "POST /repos/acme/shop/issues/comments/3/reactions": () => ({ status: 201, json: {} }),
    });
    await addReaction(ctx, 3, "+1", gh.fn);
    expect(gh.calls[0]?.body).toEqual({ content: "+1" });
    await expect(addReaction(ctx, 4, "eyes", fakeGitHub({}).fn)).resolves.toBeUndefined();
    const offline = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    await expect(addReaction(ctx, 4, "eyes", offline)).resolves.toBeUndefined();
  });
});

describe("getPullRequest", () => {
  it("reads the head commit, author and state", async () => {
    const gh = fakeGitHub({
      "GET /repos/acme/shop/pulls/7": () => ({
        json: { number: 7, state: "open", head: { sha: SHA }, user: { login: "luis" } },
      }),
    });
    expect(await getPullRequest(ctx, gh.fn)).toEqual({
      number: 7,
      headSha: SHA,
      author: "luis",
      state: "open",
    });
  });

  it("validates the payload", async () => {
    const bad = fakeGitHub({
      "GET /repos/acme/shop/pulls/7": () => ({
        json: { number: 7, state: "open", head: { sha: "main" }, user: { login: "luis" } },
      }),
    });
    await expect(getPullRequest(ctx, bad.fn)).rejects.toThrow("Unexpected pull request payload");
    await expect(getPullRequest({ ...ctx, pullRequest: null })).rejects.toThrow(
      "getPullRequest needs a pull request number",
    );
  });
});
