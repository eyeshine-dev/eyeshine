// Turns a review command from a pull-request comment into decisions, the resulting commit status and the bot reply.
import type { ReviewCommand } from "./commands";
import type { PrDecision } from "./metadata";
import type { CommitStatus } from "./status";

/** A check that can be reviewed from the pull request (same shape as github/reviewable ReviewableEntry). */
export interface ReviewTarget {
  checkId: string;
  evidenceHash: string;
}

export interface PlanInput {
  command: ReviewCommand;
  reviewable: readonly ReviewTarget[];
  /** Decisions already stored in the sticky comment. */
  decisions: readonly PrDecision[];
  /** Login of the person deciding. */
  by: string;
  /** ISO-8601 timestamp of the decision. */
  at: string;
}

export type ReviewPlan = { ok: true; added: PrDecision[]; summary: string } | { ok: false; error: string };

/**
 * The decision stored for a target: the LAST decision in `decisions` with the same checkId and evidenceHash whose action
 * is "approve" or "reject" ("update" decisions never count from pull requests); undefined when there is none.
 */
export function decisionFor(target: ReviewTarget, decisions: readonly PrDecision[]): PrDecision | undefined {
  for (let i = decisions.length - 1; i >= 0; i -= 1) {
    const decision = decisions[i];
    if (decision === undefined) {
      continue;
    }
    if (
      decision.checkId === target.checkId &&
      decision.evidenceHash === target.evidenceHash &&
      (decision.action === "approve" || decision.action === "reject")
    ) {
      return decision;
    }
  }
  return undefined;
}

/**
 * - action "update" or "undo" (they are not decisions about the evidence) → `{ ok: false, error: UPDATE_UNAVAILABLE }`
 * - checkIds "all-pending": targets = reviewable entries without a decision (decisionFor), in order; none →
 *   `{ ok: false, error: "Nothing is awaiting review." }`
 * - explicit ids: each id must be the checkId of a reviewable entry (decided or not: a person may change a decision),
 *   else `{ ok: false, error: 'Check "<id>" cannot be reviewed from this pull request.' }` for the first unknown id;
 *   targets in the order of the ids.
 * - added = one decision per target: `{ checkId, action, by, at, evidenceHash, reason? }` (reason only when the command
 *   has one).
 * - summary = `<Approved|Rejected> <n> check(s): ` + the check ids each wrapped in backticks, joined with ", ".
 */
export function planReview(input: PlanInput): ReviewPlan {
  const { command, reviewable, decisions, by, at } = input;
  const { action } = command;
  if (action === "update" || action === "undo") {
    return { ok: false, error: UPDATE_UNAVAILABLE };
  }
  let targets: ReviewTarget[];
  if (command.checkIds === "all-pending") {
    targets = reviewable.filter((t) => decisionFor(t, decisions) === undefined);
    if (targets.length === 0) {
      return { ok: false, error: "Nothing is awaiting review." };
    }
  } else {
    targets = [];
    for (const id of command.checkIds) {
      const target = reviewable.find((r) => r.checkId === id);
      if (target === undefined) {
        return { ok: false, error: `Check "${id}" cannot be reviewed from this pull request.` };
      }
      targets.push(target);
    }
  }
  const added: PrDecision[] = targets.map((target) => ({
    checkId: target.checkId,
    action,
    by,
    at,
    evidenceHash: target.evidenceHash,
    ...(command.reason !== undefined ? { reason: command.reason } : {}),
  }));
  const verb = command.action === "approve" ? "Approved" : "Rejected";
  const summary = `${verb} ${added.length} check(s): ${added.map((a) => `\`${a.checkId}\``).join(", ")}`;
  return { ok: true, added, summary };
}

export const UPDATE_UNAVAILABLE =
  "Updating baselines from pull-request comments is not available yet: run `eyeshine update <check-id>` locally (or use `eyeshine ui`) and push the new baseline.";

/**
 * Review status computed from the sticky comment, with the same rules and texts as github/status reviewStatus:
 * rejected = targets whose decisionFor has action "reject"; pending = targets without a decision.
 * - rejected > 0 → failure `<rejected> visual change(s) rejected`
 * - pending > 0 → failure `<pending> visual change(s) awaiting review`
 * - reviewable not empty → success `<count> AI-rescued change(s) reviewed`
 * - otherwise → success `No visual changes need review`
 * `context` defaults to "eyeshine/review"; `target_url` only when targetUrl is given.
 */
export function statusFromReview(
  reviewable: readonly ReviewTarget[],
  decisions: readonly PrDecision[],
  options: { context?: string; targetUrl?: string } = {},
): CommitStatus {
  const rejected = reviewable.filter((t) => decisionFor(t, decisions)?.action === "reject").length;
  const pending = reviewable.filter((t) => decisionFor(t, decisions) === undefined).length;
  let state: CommitStatus["state"];
  let description: string;
  if (rejected > 0) {
    state = "failure";
    description = `${rejected} visual change(s) rejected`;
  } else if (pending > 0) {
    state = "failure";
    description = `${pending} visual change(s) awaiting review`;
  } else if (reviewable.length > 0) {
    state = "success";
    description = `${reviewable.length} AI-rescued change(s) reviewed`;
  } else {
    state = "success";
    description = "No visual changes need review";
  }
  return {
    state,
    description,
    context: options.context ?? "eyeshine/review",
    ...(options.targetUrl !== undefined ? { target_url: options.targetUrl } : {}),
  };
}

/**
 * Markdown fenced code block that shows `text` verbatim and cannot be broken out of: the fence is a run of backticks
 * one longer than the longest run of backticks inside `text`, and at least 3. Result: the fence, the info string
 * "text", a line break, `text`, a line break and the fence again (e.g. "```text\nplain\n```").
 */
export function codeBlock(text: string): string {
  let longest = 0;
  for (const run of text.match(/`+/g) ?? []) {
    longest = Math.max(longest, run.length);
  }
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}text\n${text}\n${fence}`;
}

/**
 * Bot reply to a command. Success: `@<commenter> <summary>` + ("\n\n" + `Reason recorded.` when `reasonGiven`).
 * Failure: `@<commenter> the command could not be applied:\n\n` + codeBlock(error) — errors may contain text from the
 * comment, which must never render as Markdown (mentions, links, images).
 */
export function replyFor(commenter: string, plan: ReviewPlan, reasonGiven = false): string {
  if (plan.ok) {
    return `@${commenter} ${plan.summary}${reasonGiven ? "\n\nReason recorded." : ""}`;
  }
  return `@${commenter} the command could not be applied:\n\n${codeBlock(plan.error)}`;
}
