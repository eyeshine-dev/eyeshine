// Git operations for `/eyeshine update` from a pull request: the accepted capture (already in the repository, on the
// images branch) becomes the baseline in a commit on the pull request's branch, and the tests are dispatched again
// (pushes made with GITHUB_TOKEN do not trigger workflows).
import type { GitHubContext } from "../cli/github";

export interface PullRequestBranch {
  /** Branch name of the pull request head (e.g. "feature/x"). */
  headRef: string;
  headSha: string;
  /** "owner/repo" of the head; differs from baseRepo for pull requests from forks. */
  headRepo: string;
  baseRepo: string;
}

export interface BaselineFile {
  /** Repository path of the baseline to write. */
  path: string;
  /** Sha of a blob that already exists in the repository (the accepted capture); null deletes the file. */
  blobSha: string | null;
}

/**
 * Request conventions as in the other github/ modules (Bearer token, accept application/vnd.github+json,
 * x-github-api-version 2022-11-28, JSON bodies with content-type); non-2xx → `Error("GitHub API <METHOD> <path>: HTTP
 * <status>")` unless stated otherwise.
 */

/** One GitHub API call: the HTTP status and the parsed JSON body (null when the answer is empty). */
interface GitAnswer {
  status: number;
  json: unknown;
}

/** One entry of the tree request body. */
interface TreeEntry {
  path: string;
  mode: "100644";
  type: "blob";
  sha: string | null;
}

/** Encodes every "/"-separated segment (contents paths and branch names), keeping the separators. */
const encodePath = (p: string): string => p.split("/").map(encodeURIComponent).join("/");

/** Narrows an unknown JSON value to a plain object (arrays excluded). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads `key` out of an unknown JSON value: undefined unless the value is a plain object. */
function field(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined;
}

/**
 * One GitHub API call with the headers and JSON body conventions above. Never throws on the HTTP status: the caller
 * turns non-2xx into the shared error via ensureOk, or a specific one where the doc comments say so.
 */
async function request(
  ctx: GitHubContext,
  fetchImpl: typeof fetch,
  method: string,
  path: string,
  body?: unknown,
): Promise<GitAnswer> {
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
  const text = await response.text();
  return { status: response.status, json: text === "" ? null : JSON.parse(text) };
}

/** Throws the shared GitHub API error unless the answer is 2xx. */
function ensureOk(method: string, path: string, answer: GitAnswer): void {
  if (answer.status < 200 || answer.status >= 300) {
    throw new Error(`GitHub API ${method} ${path}: HTTP ${answer.status}`);
  }
}

/**
 * Reads a sha out of a Git API payload: the top-level `json.sha` (tree and commit creation answers) or `json[key].sha`
 * (commit answers, e.g. the `tree` key).
 * @throws {Error} "Unexpected Git API payload" when the sha is not a string.
 */
function shaOf(json: unknown, key: string): string {
  const value: unknown = field(json, key);
  if (typeof value === "string") return value;
  const sha: unknown = field(value, "sha");
  if (typeof sha !== "string") throw new Error("Unexpected Git API payload");
  return sha;
}

/**
 * `GET /repos/{repository}/pulls/{pullRequest}` → `{ headRef: head.ref, headSha: head.sha, headRepo:
 * head.repo.full_name, baseRepo: base.repo.full_name }`. head.repo is null when the fork was deleted: headRepo "".
 * @throws {TypeError} "getPullRequestBranch needs a pull request number" when ctx.pullRequest is null.
 * @throws {Error} "Unexpected pull request payload" when head.ref / head.sha / base.repo.full_name are not strings.
 */
export async function getPullRequestBranch(
  ctx: GitHubContext,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<PullRequestBranch> {
  if (ctx.pullRequest === null) {
    throw new TypeError("getPullRequestBranch needs a pull request number");
  }
  const path = `/repos/${ctx.repository}/pulls/${ctx.pullRequest}`;
  const answer = await request(ctx, fetchImpl, "GET", path);
  ensureOk("GET", path, answer);
  const head = field(answer.json, "head");
  const ref = field(head, "ref");
  const sha = field(head, "sha");
  // head.repo is null when the fork was deleted: headRepo "".
  const headRepo = field(field(head, "repo"), "full_name");
  const baseRepo = field(field(answer.json, "base"), "repo");
  const baseRepoName = field(baseRepo, "full_name");
  if (typeof ref !== "string" || typeof sha !== "string" || typeof baseRepoName !== "string") {
    throw new Error("Unexpected pull request payload");
  }
  return {
    headRef: ref,
    headSha: sha,
    headRepo: typeof headRepo === "string" ? headRepo : "",
    baseRepo: baseRepoName,
  };
}

/**
 * Sha of the blob at `path` in commit `ref`: `GET /repos/{repository}/contents/{path}?ref={ref}` with every path
 * segment encodeURIComponent-encoded (the "/" separators kept). The answer must have `type: "file"` and a string
 * `sha`, else `Error("Not a file: <path>")`. HTTP 404 → `Error("Not found: <path> at <ref>")`.
 */
export async function blobShaAt(
  ctx: GitHubContext,
  ref: string,
  path: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<string> {
  const apiPath = `/repos/${ctx.repository}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`;
  const answer = await request(ctx, fetchImpl, "GET", apiPath);
  if (answer.status === 404) {
    throw new Error(`Not found: ${path} at ${ref}`);
  }
  ensureOk("GET", apiPath, answer);
  const json: unknown = answer.json;
  const sha: unknown = isRecord(json) ? json.sha : undefined;
  if (!isRecord(json) || json.type !== "file" || typeof sha !== "string") {
    throw new Error(`Not a file: ${path}`);
  }
  return sha;
}

/** blobShaAt, or null when there is no such file. */
export async function blobShaOrNull(
  ctx: GitHubContext,
  ref: string,
  path: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<string | null> {
  try {
    return await blobShaAt(ctx, ref, path, fetchImpl);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Not found: ")) return null;
    throw error;
  }
}

/**
 * True when `path` may be written as a baseline: relative, "/"-separated segments of [A-Za-z0-9._@-] (no empty, "."
 * or ".." segment), ending in ".png", at most 300 characters, and not inside ".github/" or ".git/".
 */
export function isSafeBaselinePath(path: string): boolean {
  return (
    path.length > 0 &&
    path.length <= 300 &&
    path.endsWith(".png") &&
    !path.startsWith(".github/") &&
    !path.startsWith(".git/") &&
    path.split("/").every((s) => /^[A-Za-z0-9._@-]+$/.test(s) && s !== "." && s !== "..")
  );
}

/**
 * Commits `files` on top of `headSha` and moves `branch` to the new commit (fast-forward only):
 * 0. Every path must satisfy isSafeBaselinePath, else `TypeError("Unsafe baseline path: <path>")`; 1 to 100 files,
 *    else `TypeError("Between 1 and 100 baselines per commit")` — both before any request.
 * 1. `GET /repos/{repository}/git/commits/{headSha}` → base tree = tree.sha.
 * 2. `POST /repos/{repository}/git/trees` `{ base_tree, tree: [{ path, mode: "100644", type: "blob", sha: blobSha }] }`.
 * 3. `POST /repos/{repository}/git/commits` `{ message, tree, parents: [headSha] }`.
 * 4. `PATCH /repos/{repository}/git/refs/heads/{branch}` `{ sha, force: false }` (branch segments encoded like paths);
 *    HTTP 422 → `Error("The pull request branch moved; run the command again")`.
 * Returns the new commit sha.
 */
export async function commitBaselines(
  ctx: GitHubContext,
  branch: string,
  headSha: string,
  files: readonly BaselineFile[],
  message: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<string> {
  // 0. Validate every path and the file count before any request.
  for (const file of files) {
    if (!isSafeBaselinePath(file.path)) {
      throw new TypeError(`Unsafe baseline path: ${file.path}`);
    }
  }
  if (files.length < 1 || files.length > 100) {
    throw new TypeError("Between 1 and 100 baselines per commit");
  }

  const repo = `/repos/${ctx.repository}`;
  // 1. Tree of the head commit, the base of the new tree.
  const headCommitPath = `${repo}/git/commits/${headSha}`;
  const headCommit = await request(ctx, fetchImpl, "GET", headCommitPath);
  ensureOk("GET", headCommitPath, headCommit);
  const baseTree = shaOf(headCommit.json, "tree");

  // 2. New tree with every baseline blob.
  const treePath = `${repo}/git/trees`;
  const entries: TreeEntry[] = files.map((file) => ({
    path: file.path,
    mode: "100644",
    type: "blob",
    sha: file.blobSha,
  }));
  const tree = await request(ctx, fetchImpl, "POST", treePath, { base_tree: baseTree, tree: entries });
  ensureOk("POST", treePath, tree);
  const treeSha = shaOf(tree.json, "sha");

  // 3. One commit on top of the head commit.
  const commitPath = `${repo}/git/commits`;
  const commit = await request(ctx, fetchImpl, "POST", commitPath, {
    message,
    tree: treeSha,
    parents: [headSha],
  });
  ensureOk("POST", commitPath, commit);
  const commitSha = shaOf(commit.json, "sha");

  // 4. Fast-forward the branch to the new commit; a 422 means the branch moved.
  const refPath = `${repo}/git/refs/heads/${encodePath(branch)}`;
  const ref = await request(ctx, fetchImpl, "PATCH", refPath, { sha: commitSha, force: false });
  if (ref.status === 422) {
    throw new Error("The pull request branch moved; run the command again");
  }
  ensureOk("PATCH", refPath, ref);
  return commitSha;
}

/**
 * Starts a workflow on a branch: `POST /repos/{repository}/actions/workflows/{workflow}/dispatches` with
 * `{ ref: branch, inputs }` (inputs only when given), workflow encodeURIComponent-encoded. Answers 204.
 * HTTP 404 or 422 → `Error("Cannot start workflow <workflow>: it needs a workflow_dispatch trigger")`.
 */
export async function dispatchWorkflow(
  ctx: GitHubContext,
  workflow: string,
  branch: string,
  inputs?: Record<string, string>,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<void> {
  const path = `/repos/${ctx.repository}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`;
  const answer = await request(ctx, fetchImpl, "POST", path, {
    ref: branch,
    ...(inputs ? { inputs } : {}),
  });
  if (answer.status === 404 || answer.status === 422) {
    throw new Error(`Cannot start workflow ${workflow}: it needs a workflow_dispatch trigger`);
  }
  ensureOk("POST", path, answer);
}

/**
 * The open pull request whose head is `branch` of this repository (workflow_dispatch runs have no pull request in
 * their event): `GET /repos/{repository}/pulls?head=<owner>:<branch>&state=open&per_page=2`. Exactly one →
 * `{ number, headSha }`; none or several → null.
 */
export async function findOpenPullRequest(
  ctx: GitHubContext,
  branch: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<{ number: number; headSha: string } | null> {
  const owner = ctx.repository.split("/")[0] ?? "";
  const path = `/repos/${ctx.repository}/pulls?head=${encodeURIComponent(`${owner}:${branch}`)}&state=open&per_page=2`;
  const answer = await request(ctx, fetchImpl, "GET", path);
  ensureOk("GET", path, answer);
  if (!Array.isArray(answer.json) || answer.json.length !== 1) return null;
  const number = field(answer.json[0], "number");
  const headSha = field(field(answer.json[0], "head"), "sha");
  return typeof number === "number" && typeof headSha === "string" ? { number, headSha } : null;
}
