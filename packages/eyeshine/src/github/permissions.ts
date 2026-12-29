// Who may decide on visual changes from a pull-request comment.
import type { GitHubContext } from "../cli/github";

export type Permission = "admin" | "maintain" | "write" | "triage" | "read" | "none";

export interface ReviewerContext {
  /** Login of the comment author. */
  commenter: string;
  permission: Permission;
  /** Login of the pull-request author. */
  prAuthor: string;
  /** Allow the PR author to approve their own changes (default policy: no). */
  allowSelfApproval: boolean;
  action: "approve" | "reject" | "update";
}

export type ReviewerCheck = { ok: true } | { ok: false; reason: string };

/**
 * Rules, in this order:
 * 1. bots (login ending with "[bot]", case-insensitive) → `Bots cannot review visual changes`
 * 2. permission other than admin, maintain or write → `@<commenter> needs write access to review visual changes (has <permission>)`
 * 3. action "approve" by the PR author (logins compared case-insensitively) without allowSelfApproval →
 *    `Pull request authors cannot approve their own visual changes`
 * Otherwise `{ ok: true }` (authors may reject, and may update baselines: that is an intended change they commit to).
 */
export function canReview(ctx: ReviewerContext): ReviewerCheck {
  if (ctx.commenter.toLowerCase().endsWith("[bot]")) {
    return { ok: false, reason: "Bots cannot review visual changes" };
  }
  if (ctx.permission !== "admin" && ctx.permission !== "maintain" && ctx.permission !== "write") {
    return {
      ok: false,
      reason: `@${ctx.commenter} needs write access to review visual changes (has ${ctx.permission})`,
    };
  }
  if (
    ctx.action === "approve" &&
    ctx.commenter.toLowerCase() === ctx.prAuthor.toLowerCase() &&
    !ctx.allowSelfApproval
  ) {
    return { ok: false, reason: "Pull request authors cannot approve their own visual changes" };
  }
  return { ok: true };
}

/**
 * Repository permission of a user: `GET {apiUrl}/repos/{repository}/collaborators/{user}/permission` (user encoded
 * with encodeURIComponent), headers `authorization: Bearer <token>`, `accept: application/vnd.github+json`,
 * `x-github-api-version: 2022-11-28`.
 * The answer's `role_name` is used when it is one of the Permission values, else `permission` when it is one, else
 * "none". HTTP 404 → "none". Other non-2xx → `Error("GitHub API GET <path>: HTTP <status>")` where <path> is the URL
 * without apiUrl.
 */
const PERMISSIONS: readonly Permission[] = ["admin", "maintain", "write", "triage", "read", "none"];

function isPermission(value: unknown): value is Permission {
  return typeof value === "string" && PERMISSIONS.includes(value as Permission);
}

export async function fetchPermission(
  ctx: GitHubContext,
  user: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<Permission> {
  const path = `/repos/${ctx.repository}/collaborators/${encodeURIComponent(user)}/permission`;
  const response = await fetchImpl(`${ctx.apiUrl}${path}`, {
    method: "GET",
    headers: {
      authorization: `Bearer ${ctx.token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
    },
  });
  if (response.status === 404) return "none";
  if (!response.ok) {
    throw new Error(`GitHub API GET ${path}: HTTP ${response.status}`);
  }
  const body = (await response.json()) as { permission?: unknown; role_name?: unknown };
  if (isPermission(body.role_name)) return body.role_name;
  if (isPermission(body.permission)) return body.permission;
  return "none";
}
