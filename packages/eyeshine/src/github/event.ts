// GitHub Actions event payloads used by the pull-request review flow (GITHUB_EVENT_PATH). Payloads are read
// defensively: every field is type-checked, nothing is trusted by shape.

export interface ReviewComment {
  commentId: number;
  body: string;
  commenter: string;
  /** "User", "Bot" or "Organization" (as sent by GitHub; "" when absent). */
  commenterType: string;
  prNumber: number;
}

export type CommentEventResult = { ok: true; comment: ReviewComment } | { ok: false; reason: string };

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Head commit of a `pull_request` / `pull_request_target` event: `pull_request.head.sha` when it is a 40- or 64-char
 * lowercase hex string; null otherwise (other events, missing or malformed fields).
 */
export function pullRequestHeadSha(event: unknown): string | null {
  const sha = record(record(record(event)?.pull_request)?.head)?.sha;
  return typeof sha === "string" && /^[0-9a-f]{40}$|^[0-9a-f]{64}$/.test(sha) ? sha : null;
}

/**
 * True when a `pull_request` event comes from a fork: the head repository differs from the base repository, or no
 * longer exists (`head.repo` is null). GitHub gives the workflows of those events a read-only token, whatever
 * `permissions` say. False for other events and for payloads without `base.repo.full_name`.
 */
export function isForkPullRequest(event: unknown): boolean {
  const pullRequest = record(record(event)?.pull_request);
  const base = record(record(pullRequest?.base)?.repo)?.full_name;
  const head = record(pullRequest?.head);
  if (typeof base !== "string" || head === null) return false;
  const name = record(head.repo)?.full_name;
  return typeof name !== "string" || name.toLowerCase() !== base.toLowerCase();
}

/**
 * Review command candidate from an `issue_comment` event. Checks, in order (first failure wins):
 * 1. `action` must be "created" → else reason `Ignoring comment action "<action>"` (String(action) when not a string)
 * 2. `issue.pull_request` must be a non-null object → else "Not a pull request comment"
 * 3. `issue.number` must be a positive integer, `comment.id` a positive integer, `comment.body` a string and
 *    `comment.user.login` a non-empty string → else "Malformed issue_comment payload"
 * commenterType = `comment.user.type` when it is a string, else "".
 */
export function parseCommentEvent(event: unknown): CommentEventResult {
  const e = record(event);
  const action = e?.action;
  if (action !== "created") return { ok: false, reason: `Ignoring comment action "${String(action)}"` };
  const issue = record(e?.issue);
  if (record(issue?.pull_request) === null) return { ok: false, reason: "Not a pull request comment" };
  const comment = record(e?.comment);
  const user = record(comment?.user);
  const number = issue?.number;
  const id = comment?.id;
  const body = comment?.body;
  const login = user?.login;
  if (
    typeof number !== "number" ||
    !Number.isInteger(number) ||
    number <= 0 ||
    typeof id !== "number" ||
    !Number.isInteger(id) ||
    id <= 0 ||
    typeof body !== "string" ||
    typeof login !== "string" ||
    login === ""
  ) {
    return { ok: false, reason: "Malformed issue_comment payload" };
  }
  return {
    ok: true,
    comment: {
      commentId: id,
      body,
      commenter: login,
      commenterType: typeof user?.type === "string" ? user.type : "",
      prNumber: number,
    },
  };
}

/**
 * Link to the workflow run: `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}` when the three
 * variables are non-empty and GITHUB_RUN_ID is all digits; undefined otherwise.
 */
export function runUrlFromEnv(env: Readonly<Record<string, string | undefined>>): string | undefined {
  const server = env.GITHUB_SERVER_URL;
  const repo = env.GITHUB_REPOSITORY;
  const id = env.GITHUB_RUN_ID;
  if (
    typeof server !== "string" ||
    server === "" ||
    typeof repo !== "string" ||
    repo === "" ||
    typeof id !== "string" ||
    id === "" ||
    !/^\d+$/.test(id)
  ) {
    return undefined;
  }
  return `${server}/${repo}/actions/runs/${id}`;
}

export interface CommentEdit {
  commentId: number;
  /** Body after the edit. */
  body: string;
  /** Body before the edit (`changes.body.from`). */
  previousBody: string;
  /** Login of the comment author (for the sticky comment: the bot). */
  author: string;
  /** Login of the person who edited it (`sender.login`). */
  editor: string;
  /** `sender.type` when it is a string, else "". */
  editorType: string;
  prNumber: number;
}

export type CommentEditResult = { ok: true; edit: CommentEdit } | { ok: false; reason: string };

/**
 * An edit of a pull-request comment (`issue_comment` event with action "edited"). Checks, in order (first failure
 * wins):
 * 1. `action` must be "edited" → else `Ignoring comment action "<String(action)>"`
 * 2. `issue.pull_request` must be a non-null object → else "Not a pull request comment"
 * 3. `changes.body.from` must be a string → else "The edit did not change the body"
 * 4. `issue.number` and `comment.id` positive integers, `comment.body` a string, `comment.user.login` and
 *    `sender.login` non-empty strings → else "Malformed issue_comment payload"
 */
export function parseCommentEditEvent(event: unknown): CommentEditResult {
  const e = record(event);
  const action = e?.action;
  if (action !== "edited") return { ok: false, reason: `Ignoring comment action "${String(action)}"` };
  const issue = record(e?.issue);
  if (record(issue?.pull_request) === null) return { ok: false, reason: "Not a pull request comment" };
  const from = record(record(e?.changes)?.body)?.from;
  if (typeof from !== "string") return { ok: false, reason: "The edit did not change the body" };
  const comment = record(e?.comment);
  const user = record(comment?.user);
  const sender = record(e?.sender);
  const number = issue?.number;
  const id = comment?.id;
  const body = comment?.body;
  const author = user?.login;
  const editor = sender?.login;
  if (
    typeof number !== "number" ||
    !Number.isInteger(number) ||
    number <= 0 ||
    typeof id !== "number" ||
    !Number.isInteger(id) ||
    id <= 0 ||
    typeof body !== "string" ||
    typeof author !== "string" ||
    author === "" ||
    typeof editor !== "string" ||
    editor === ""
  ) {
    return { ok: false, reason: "Malformed issue_comment payload" };
  }
  return {
    ok: true,
    edit: {
      commentId: id,
      body,
      previousBody: from,
      author,
      editor,
      editorType: typeof sender?.type === "string" ? sender.type : "",
      prNumber: number,
    },
  };
}
