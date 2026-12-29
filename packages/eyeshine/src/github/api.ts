// GitHub REST calls of the pull-request review flow. The sticky comment is trusted only when the bot wrote it: anyone
// can post a comment containing the marker, so comments by other authors are ignored.
import type { GitHubContext } from "../cli/github";

export const DEFAULT_BOT_LOGIN = "github-actions[bot]";

export interface StickyComment {
  id: number;
  body: string;
}

export interface PullRequestInfo {
  number: number;
  /** Head commit sha. */
  headSha: string;
  /** Login of the pull-request author. */
  author: string;
  state: "open" | "closed";
}

/** A GitHub REST call that answered with an error status. */
export class GitHubApiError extends Error {
  constructor(
    method: string,
    path: string,
    /** HTTP status of the answer. */
    readonly status: number,
    detail = "",
  ) {
    super(`GitHub API ${method} ${path}: HTTP ${status}${detail === "" ? "" : ` ${detail}`}`);
    this.name = "GitHubApiError";
  }
}

/**
 * Shared request helper for this module (private): `fetchImpl(apiUrl + path, { method, headers, body })` with headers
 * `authorization: Bearer <token>`, `accept: application/vnd.github+json`, `x-github-api-version: 2022-11-28`, plus
 * `content-type: application/json` when there is a body (JSON.stringify). Non-2xx → GitHubApiError
 * ("GitHub API <METHOD> <path>: HTTP <status>"). Returns the parsed JSON body (null for an empty body).
 */
async function request(
  ctx: GitHubContext,
  fetchImpl: typeof fetch,
  method: string,
  path: string,
  body?: unknown,
): Promise<unknown> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${ctx.token}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    ...(body !== undefined ? { "content-type": "application/json" } : {}),
  };
  const response = await fetchImpl(`${ctx.apiUrl}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new GitHubApiError(method, path, response.status);
  const text = await response.text();
  return text === "" ? null : JSON.parse(text);
}

interface CommentAnswer {
  id: number;
  body?: unknown;
  user?: { login?: unknown } | null;
}

/** Narrows an unknown JSON value to a comment item (numeric id). */
function isComment(value: unknown): value is CommentAnswer {
  return typeof value === "object" && value !== null && typeof (value as { id?: unknown }).id === "number";
}

/**
 * The sticky comment: pages through `GET /repos/{repository}/issues/{pullRequest}/comments?per_page=100&page=<n>`
 * (n = 1, 2, …; stop after a page with fewer than 100 items) and returns the LAST comment whose body contains `marker`
 * AND whose `user.login` equals `botLogin` (case-insensitive): the results of the latest run. null when there is none.
 * @throws {TypeError} "findStickyComment needs a pull request number" when ctx.pullRequest is null.
 */
export async function findStickyComment(
  ctx: GitHubContext,
  marker: string,
  botLogin: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<StickyComment | null> {
  if (ctx.pullRequest === null) {
    throw new TypeError("findStickyComment needs a pull request number");
  }
  const base = `/repos/${ctx.repository}/issues/${ctx.pullRequest}/comments`;
  let latest: StickyComment | null = null;
  for (let page = 1; ; page++) {
    const answer = await request(ctx, fetchImpl, "GET", `${base}?per_page=100&page=${page}`);
    const list: unknown[] = Array.isArray(answer) ? answer : [];
    for (const item of list) {
      if (
        isComment(item) &&
        typeof item.body === "string" &&
        item.body.includes(marker) &&
        typeof item.user?.login === "string" &&
        item.user.login.toLowerCase() === botLogin.toLowerCase()
      ) {
        latest = { id: item.id, body: item.body };
      }
    }
    if (list.length < 100) break;
  }
  return latest;
}

/** `PATCH /repos/{repository}/issues/comments/{id}` with `{ body }`. */
export async function updateComment(
  ctx: GitHubContext,
  id: number,
  body: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<void> {
  await request(ctx, fetchImpl, "PATCH", `/repos/${ctx.repository}/issues/comments/${id}`, { body });
}

/** `POST /repos/{repository}/issues/{pullRequest}/comments` with `{ body }`; returns the new comment id. */
export async function createComment(
  ctx: GitHubContext,
  body: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<number> {
  if (ctx.pullRequest === null) {
    throw new TypeError("createComment needs a pull request number");
  }
  const answer = await request(
    ctx,
    fetchImpl,
    "POST",
    `/repos/${ctx.repository}/issues/${ctx.pullRequest}/comments`,
    { body },
  );
  if (isComment(answer)) return answer.id;
  throw new Error("Unexpected comment payload");
}

/**
 * `POST /repos/{repository}/issues/comments/{commentId}/reactions` with `{ content }`. Reactions are a courtesy: any
 * error (network or HTTP) is swallowed.
 */
export async function addReaction(
  ctx: GitHubContext,
  commentId: number,
  content: "+1" | "-1" | "eyes" | "confused",
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<void> {
  try {
    await request(ctx, fetchImpl, "POST", `/repos/${ctx.repository}/issues/comments/${commentId}/reactions`, {
      content,
    });
  } catch {
    // Reactions are a courtesy: never let them break the review flow.
  }
}

/**
 * `GET /repos/{repository}/pulls/{pullRequest}` → `{ number, headSha: head.sha, author: user.login, state }`.
 * @throws {TypeError} "getPullRequest needs a pull request number" when ctx.pullRequest is null.
 * @throws {Error} "Unexpected pull request payload" when head.sha is not a 40/64-char hex string, user.login is not a
 * string or state is not "open"/"closed".
 */
export async function getPullRequest(
  ctx: GitHubContext,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<PullRequestInfo> {
  if (ctx.pullRequest === null) {
    throw new TypeError("getPullRequest needs a pull request number");
  }
  const answer: unknown = await request(
    ctx,
    fetchImpl,
    "GET",
    `/repos/${ctx.repository}/pulls/${ctx.pullRequest}`,
  );
  const raw =
    typeof answer === "object" && answer !== null
      ? (answer as {
          number?: unknown;
          state?: unknown;
          head?: { sha?: unknown };
          user?: { login?: unknown };
        })
      : null;
  const sha = raw?.head?.sha;
  if (
    raw === null ||
    typeof raw.number !== "number" ||
    (raw.state !== "open" && raw.state !== "closed") ||
    typeof sha !== "string" ||
    !/^[0-9a-f]{40}$|^[0-9a-f]{64}$/.test(sha) ||
    typeof raw.user?.login !== "string"
  ) {
    throw new Error("Unexpected pull request payload");
  }
  return {
    number: raw.number,
    headSha: sha,
    author: raw.user?.login as string,
    state: raw.state as "open" | "closed",
  };
}
