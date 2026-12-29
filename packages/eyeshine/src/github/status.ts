// The `eyeshine/review` commit status: green only when no AI-rescued change awaits review or was rejected.
import type { GitHubContext } from "../cli/github";
import type { RunManifest } from "../core/schema/manifest";
import { GitHubApiError } from "./api";

export interface CommitStatus {
  state: "success" | "failure" | "error" | "pending";
  description: string;
  context: string;
  target_url?: string;
}

function limit(text: string): string {
  return text.length > 140 ? `${text.slice(0, 139)}…` : text;
}

/**
 * Review status of a run. Counts: rejected = checks with status "ai-rescued" whose `review.decision.action` is
 * "reject"; pending = `manifest.summary.pendingReview`; rescued = `manifest.summary.aiRescued`.
 * - rejected > 0 → failure, `<rejected> visual change(s) rejected` (pending ones are not mentioned)
 * - pending > 0 → failure, `<pending> visual change(s) awaiting review`
 * - rescued > 0 → success, `<rescued> AI-rescued change(s) reviewed`
 * - otherwise → success, `No visual changes need review`
 * Deterministic failures are not part of this status (the test job reports them).
 * `context` defaults to "eyeshine/review"; `target_url` only when `targetUrl` is given. Descriptions longer than 140
 * characters (GitHub's limit) are cut to 139 characters + "…".
 */
export function reviewStatus(
  manifest: RunManifest,
  options: { context?: string; targetUrl?: string } = {},
): CommitStatus {
  const rejected = manifest.checks.filter(
    (c) => c.status === "ai-rescued" && c.review?.decision?.action === "reject",
  ).length;
  const pending = manifest.summary.pendingReview;
  const rescued = manifest.summary.aiRescued;
  let state: CommitStatus["state"];
  let description: string;
  if (rejected > 0) {
    state = "failure";
    description = `${rejected} visual change(s) rejected`;
  } else if (pending > 0) {
    state = "failure";
    description = `${pending} visual change(s) awaiting review`;
  } else if (rescued > 0) {
    state = "success";
    description = `${rescued} AI-rescued change(s) reviewed`;
  } else {
    state = "success";
    description = "No visual changes need review";
  }
  return {
    state,
    description: limit(description),
    context: options.context ?? "eyeshine/review",
    ...(options.targetUrl !== undefined ? { target_url: options.targetUrl } : {}),
  };
}

/**
 * `POST {apiUrl}/repos/{repository}/statuses/{sha}` with the status as JSON body. Headers: `authorization: Bearer
 * <token>`, `accept: application/vnd.github+json`, `x-github-api-version: 2022-11-28`, `content-type:
 * application/json`.
 * @throws {TypeError} when sha is not 7–64 hexadecimal characters.
 * @throws {GitHubApiError} `GitHub API POST /repos/<repository>/statuses/<sha>: HTTP <status> <first 200 chars of the body>`.
 */
export async function postCommitStatus(
  ctx: GitHubContext,
  sha: string,
  status: CommitStatus,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<void> {
  if (!/^[0-9a-f]{7,64}$/i.test(sha)) {
    throw new TypeError(`Invalid commit sha "${sha}"`);
  }
  const path = `/repos/${ctx.repository}/statuses/${sha}`;
  const response = await fetchImpl(`${ctx.apiUrl}${path}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${ctx.token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "content-type": "application/json",
    },
    body: JSON.stringify(status),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new GitHubApiError("POST", path, response.status, text.slice(0, 200));
  }
}
