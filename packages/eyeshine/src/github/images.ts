// Images for pull-request comments. GitHub has no API to attach images to comments, so they are committed to a
// dedicated branch (one commit per run, through the Git data API) and linked by commit sha, so links never change.
import type { GitHubContext } from "../cli/github";

export interface ImageFile {
  /** Path inside the branch, e.g. "pr-7/20261214-101010-abcd/home--page/diff.png". */
  path: string;
  content: Uint8Array;
}

export interface UploadResult {
  commitSha: string;
  /** URL of each uploaded file, by path. */
  urls: Record<string, string>;
}

export const MAX_FILES = 60;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

/** Branch names: one or more safe segments (letters, digits, ".", "_" and "-") joined by "/". */
const BRANCH_PATTERN = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
/** One path segment of an image path: safe characters, at least one of them. */
const SEGMENT_PATTERN = /^[A-Za-z0-9._-]+$/;

/** One Git data API call: the HTTP status and the parsed JSON body (null when the answer is empty). */
interface GitAnswer {
  status: number;
  json: unknown;
}

/** One entry of the tree request body. */
interface TreeEntry {
  path: string;
  mode: "100644";
  type: "blob";
  sha: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Reads a sha out of a Git API payload: `json[key].sha` for ref (`object`) and commit (`tree`) answers, or the
 * top-level `json.sha` for blob/tree/commit creation answers.
 * @throws {Error} "Unexpected Git API payload" when the sha is not a string.
 */
function shaOf(json: unknown, key: string): string {
  const value: unknown = isRecord(json) ? json[key] : undefined;
  if (typeof value === "string") return value;
  const sha: unknown = isRecord(value) ? value.sha : undefined;
  if (typeof sha !== "string") throw new Error("Unexpected Git API payload");
  return sha;
}

/** Throws the shared GitHub API error unless the answer is 2xx. */
function ensureOk(method: string, path: string, answer: GitAnswer): void {
  if (answer.status < 200 || answer.status >= 300) {
    throw new Error(`GitHub API ${method} ${path}: HTTP ${answer.status}`);
  }
}

/**
 * Validates the inputs before any request (TypeError with these messages):
 * - branch must match /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/, be at most 100 characters and contain no ".." →
 *   `Invalid branch name "<branch>"`
 * - every path: segments separated by "/", each matching /^[A-Za-z0-9._-]+$/ and not "." or ".." →
 *   `Invalid image path "<path>"`
 * - files.length between 1 and MAX_FILES → `Between 1 and 60 images per upload`
 * - each content at most MAX_FILE_BYTES → `Image too large: <path>`
 *
 * Then, with the request conventions of the other github/ modules (Bearer token, accept
 * application/vnd.github+json, x-github-api-version 2022-11-28, JSON bodies with content-type; non-2xx →
 * `Error("GitHub API <METHOD> <path>: HTTP <status>")`):
 * 1. `GET /repos/{repository}/git/ref/heads/{branch}` → parent = object.sha; HTTP 404 → no branch (parent null).
 * 2. With a parent: `GET /repos/{repository}/git/commits/{parent}` → baseTree = tree.sha.
 * 3. For each file in order: `POST /repos/{repository}/git/blobs` `{ content: <base64>, encoding: "base64" }` → sha.
 * 4. `POST /repos/{repository}/git/trees` `{ base_tree?: baseTree, tree: [{ path, mode: "100644", type: "blob", sha }] }`
 *    (base_tree only with a parent) → tree sha.
 * 5. `POST /repos/{repository}/git/commits` `{ message, tree, parents: parent ? [parent] : [] }` → commit sha.
 * 6. With a parent: `PATCH /repos/{repository}/git/refs/heads/{branch}` `{ sha, force: false }`; without:
 *    `POST /repos/{repository}/git/refs` `{ ref: "refs/heads/<branch>", sha }`.
 *    When this step answers HTTP 422 (another run moved the branch), the whole sequence (steps 1–6) is retried once.
 * URLs: `<serverUrl>/<repository>/blob/<commitSha>/<path>?raw=true`, serverUrl without trailing slashes.
 */
export async function uploadImages(
  ctx: GitHubContext,
  branch: string,
  files: readonly ImageFile[],
  message: string,
  serverUrl: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<UploadResult> {
  if (!BRANCH_PATTERN.test(branch) || branch.length > 100 || branch.includes("..")) {
    throw new TypeError(`Invalid branch name "${branch}"`);
  }
  for (const file of files) {
    const segments = file.path.split("/");
    if (segments.some((segment) => segment === "." || segment === ".." || !SEGMENT_PATTERN.test(segment))) {
      throw new TypeError(`Invalid image path "${file.path}"`);
    }
  }
  if (files.length < 1 || files.length > MAX_FILES) {
    throw new TypeError(`Between 1 and ${MAX_FILES} images per upload`);
  }
  for (const file of files) {
    if (file.content.length > MAX_FILE_BYTES) {
      throw new TypeError(`Image too large: ${file.path}`);
    }
  }

  const request = async (method: string, path: string, body?: unknown): Promise<GitAnswer> => {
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
  };

  const repo = `/repos/${ctx.repository}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    // 1. Parent commit of the branch; a 404 means the branch does not exist yet.
    const refPath = `${repo}/git/ref/heads/${branch}`;
    const refAnswer = await request("GET", refPath);
    let parent: string | null = null;
    if (refAnswer.status !== 404) {
      ensureOk("GET", refPath, refAnswer);
      parent = shaOf(refAnswer.json, "object");
    }

    // 2. Tree of the parent commit, the base of the new tree.
    let baseTree: string | null = null;
    if (parent !== null) {
      const parentCommitPath = `${repo}/git/commits/${parent}`;
      const parentCommit = await request("GET", parentCommitPath);
      ensureOk("GET", parentCommitPath, parentCommit);
      baseTree = shaOf(parentCommit.json, "tree");
    }

    // 3. One blob per file, in order.
    const blobPath = `${repo}/git/blobs`;
    const entries: TreeEntry[] = [];
    for (const file of files) {
      const blob = await request("POST", blobPath, {
        content: Buffer.from(file.content).toString("base64"),
        encoding: "base64",
      });
      ensureOk("POST", blobPath, blob);
      entries.push({ path: file.path, mode: "100644", type: "blob", sha: shaOf(blob.json, "sha") });
    }

    // 4. New tree, on top of the parent tree only when the branch exists.
    const treePath = `${repo}/git/trees`;
    const tree = await request("POST", treePath, {
      ...(baseTree !== null ? { base_tree: baseTree } : {}),
      tree: entries,
    });
    ensureOk("POST", treePath, tree);
    const treeSha = shaOf(tree.json, "sha");

    // 5. One commit with every image.
    const newCommitPath = `${repo}/git/commits`;
    const newCommit = await request("POST", newCommitPath, {
      message,
      tree: treeSha,
      parents: parent !== null ? [parent] : [],
    });
    ensureOk("POST", newCommitPath, newCommit);
    const commitSha = shaOf(newCommit.json, "sha");

    // 6. Point the branch at the new commit; a 422 means another run moved it, so retry the whole sequence once.
    const updateMethod = parent !== null ? "PATCH" : "POST";
    const updatePath = parent !== null ? `${repo}/git/refs/heads/${branch}` : `${repo}/git/refs`;
    const updateBody =
      parent !== null ? { sha: commitSha, force: false } : { ref: `refs/heads/${branch}`, sha: commitSha };
    const update = await request(updateMethod, updatePath, updateBody);
    if (update.status === 422 && attempt === 0) continue;
    ensureOk(updateMethod, updatePath, update);

    const base = serverUrl.replace(/\/+$/, "");
    const urls: Record<string, string> = {};
    for (const file of files) {
      urls[file.path] = `${base}/${ctx.repository}/blob/${commitSha}/${file.path}?raw=true`;
    }
    return { commitSha, urls };
  }
  // Unreachable in practice: only the first attempt continues (after a 422), and every other path returns or
  // throws; the trailing throw only satisfies the compiler.
  throw new Error("uploadImages: the retry loop ended without a result");
}
