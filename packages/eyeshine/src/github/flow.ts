// Pull-request review flow: the e2e job publishes results, images and the review status; the comment job turns
// `/eyeshine approve|reject` comments and ticked review boxes into evidence-bound decisions. The comment job never
// checks out or runs pull-request code: everything it needs is in the sticky comment, trusted only when the bot
// wrote it.
import { readFile } from "node:fs/promises";
import type { GitHubContext } from "../cli/github";
import { COMMENT_MARKER } from "../core/markdown-summary";
import { applyLedger } from "../core/review";
import type { RunManifest } from "../core/schema/manifest";
import { summarize } from "../core/summary";
import { resolveInside } from "../ui/sandbox";
import {
  type AcceptedBaseline,
  acceptedList,
  decodeAccepted,
  lastAccepted,
  newlyUntickedAccepted,
  unlist,
  withAccepted,
} from "./accepted";
import {
  addReaction,
  createComment,
  findStickyComment,
  getPullRequest,
  type StickyComment,
  updateComment,
} from "./api";
import {
  markUpdated,
  newlyTicked,
  newlyTickedUpdates,
  newlyUnticked,
  setBoxes,
  setReviewState,
  tickedUpdates,
} from "./checkboxes";
import { parseReviewCommand, type ReviewCommand } from "./commands";
import {
  type CheckImageUrls,
  newBaselineStateText,
  renderPrComment,
  reviewStateText,
  setBaselineTitle,
  setHeading,
  summaryWithDecisions,
} from "./comment";
import { parseCommentEditEvent, parseCommentEvent } from "./event";
import {
  blobShaAt,
  blobShaOrNull,
  commitBaselines,
  dispatchWorkflow,
  getPullRequestBranch,
  type PullRequestBranch,
} from "./git";
import { changesSince, sameResults, sinceBlockOf, supersede } from "./history";
import { type ImageFile, MAX_FILES, uploadImages } from "./images";
import { decodeMetadata, ledgerOf, mergeDecisions, type PrDecision, withMetadata } from "./metadata";
import { canReview, fetchPermission } from "./permissions";
import { decisionFor, planReview, replyFor, statusFromReview } from "./review-plan";
import {
  decodeReviewable,
  type ReviewableBlock,
  resultsOf,
  reviewableFrom,
  withReviewable,
} from "./reviewable";
import { postCommitStatus, reviewStatus } from "./status";
import { decodeUpdatable, planUpdate, type UpdatableEntry, updatableFrom, withUpdatable } from "./updatable";

export interface FlowOptions {
  ctx: GitHubContext;
  /** Login of the account that writes the sticky comment (default github-actions[bot]). */
  botLogin: string;
  fetchImpl: typeof fetch;
  log: (line: string) => void;
  /** Link for the commit status (the workflow run). */
  targetUrl?: string;
  /** Commit status context (default eyeshine/review). */
  statusContext?: string;
}

export interface ImageOptions {
  /** Branch that stores the images (created when missing). */
  branch: string;
  /** e.g. https://github.com */
  serverUrl: string;
  /** Directory of the run (artifact paths are relative to it). */
  runDir: string;
  /**
   * Baselines directory relative to the repository root ("/" separators). When set, failed, rejected, rescued and new
   * checks get an "Approve and make it the new baseline" box (`/eyeshine update`).
   */
  baselinesDir?: string;
}

interface PublishedImages {
  urls: Record<string, CheckImageUrls>;
  /** The uploaded capture of each check: commit of the images branch and path in it. */
  actual: Record<string, { commit: string; path: string }>;
}

const IMAGE_KINDS = ["baseline", "actual", "diff"] as const;

function statusOptions(options: { statusContext?: string; targetUrl?: string }) {
  return {
    ...(options.statusContext ? { context: options.statusContext } : {}),
    ...(options.targetUrl ? { targetUrl: options.targetUrl } : {}),
  };
}

/**
 * Uploads the baseline, actual and diff images of the checks shown in the comment (not passed), at most MAX_FILES
 * files. Failures (for example a read-only token on fork pull requests) are logged: the comment is posted without
 * images.
 */
async function publishImages(
  manifest: RunManifest,
  options: FlowOptions & { images: ImageOptions },
): Promise<PublishedImages> {
  const files: Array<ImageFile & { checkId: string; kind: (typeof IMAGE_KINDS)[number] }> = [];
  for (const check of manifest.checks) {
    if (check.status === "passed") continue;
    for (const kind of IMAGE_KINDS) {
      const relative = check.artifacts[kind];
      const file = relative === undefined ? null : resolveInside(options.images.runDir, relative);
      if (file === null || files.length >= MAX_FILES) continue;
      try {
        const content = await readFile(file);
        const path = `pr-${options.ctx.pullRequest}/${manifest.run.id}/${check.id}/${kind}.png`;
        files.push({ path, content, checkId: check.id, kind });
      } catch {
        // Missing artifact: no image of this kind.
      }
    }
  }
  if (files.length === 0) return { urls: {}, actual: {} };
  try {
    const result = await uploadImages(
      options.ctx,
      options.images.branch,
      files.map(({ path, content }) => ({ path, content })),
      `eyeshine: images of run ${manifest.run.id} (PR #${options.ctx.pullRequest})`,
      options.images.serverUrl,
      options.fetchImpl,
    );
    const urls: Record<string, CheckImageUrls> = {};
    const actual: Record<string, { commit: string; path: string }> = {};
    for (const file of files) {
      const url = result.urls[file.path];
      if (url !== undefined) urls[file.checkId] = { ...urls[file.checkId], [file.kind]: url };
      if (file.kind === "actual") actual[file.checkId] = { commit: result.commitSha, path: file.path };
    }
    options.log(
      `Images: ${files.length} file(s) on ${options.images.branch} (${result.commitSha.slice(0, 7)})`,
    );
    return { urls, actual };
  } catch (error) {
    options.log(
      `Images not published (${error instanceof Error ? error.message : String(error)}); the comment has none`,
    );
    return { urls: {}, actual: {} };
  }
}

function stickyBody(
  manifest: RunManifest,
  sha: string,
  decisions: readonly PrDecision[],
  extra: {
    reportUrl?: string;
    questionsUrl?: string;
    pullRequest: number | null;
    images: Record<string, CheckImageUrls>;
    updatable: UpdatableEntry[];
    since: string;
    accepted: readonly AcceptedBaseline[];
  },
): string {
  const reviewable = reviewableFrom(manifest);
  const summary = summaryWithDecisions(manifest.summary, reviewable, decisions);
  const text = `${COMMENT_MARKER}\n${renderPrComment(
    { ...manifest, summary },
    {
      ...(extra.reportUrl ? { reportUrl: extra.reportUrl } : {}),
      ...(extra.questionsUrl ? { questionsUrl: extra.questionsUrl } : {}),
      ...(extra.pullRequest !== null ? { pullRequest: extra.pullRequest } : {}),
      sha,
      since: extra.since,
      acceptedList: acceptedList(extra.accepted),
      images: extra.images,
      reviewable,
      decisions,
      updatable: extra.updatable,
    },
  )}`;
  const results = resultsOf(manifest);
  const withBlocks = withReviewable(withMetadata(text, decisions), {
    sha,
    entries: reviewable,
    summary,
    ...(results !== undefined ? { results } : {}),
  });
  return withAccepted(withUpdatable(withBlocks, { sha, entries: extra.updatable }), extra.accepted);
}

/** The accepted baselines that are still in the branch: another commit may have changed the picture since. */
async function inForce(
  accepted: readonly AcceptedBaseline[],
  sha: string,
  { ctx, fetchImpl }: Pick<FlowOptions, "ctx" | "fetchImpl">,
): Promise<AcceptedBaseline[]> {
  const gone = new Set<string>();
  for (const checkId of new Set(accepted.map((entry) => entry.checkId))) {
    const last = lastAccepted(accepted, checkId);
    if (last === undefined) continue;
    // When GitHub does not answer, the baseline stays in the list: taking it back checks this again.
    const now = await blobShaOrNull(ctx, sha, last.baselinePath, fetchImpl).catch(() => last.blob);
    if (now !== last.blob) gone.add(checkId);
  }
  return accepted.filter((entry) => !gone.has(entry.checkId));
}

/**
 * e2e job, before the tests: the decisions made in the pull request, for the ledger of the runner. A person's decision
 * on the same differences then holds, instead of asking the model again, which may answer something else.
 */
export async function pullRequestDecisions(
  ctx: GitHubContext,
  botLogin: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<PrDecision[]> {
  const sticky = await findStickyComment(ctx, COMMENT_MARKER, botLogin, fetchImpl);
  return sticky === null ? [] : decodeMetadata(sticky.body);
}

/**
 * e2e job, after the tests: applies the decisions made in the pull request to the run (same evidence only), posts the
 * review status on the head commit, publishes the images and comments the results.
 *
 * Every run with other results writes a new comment, with what changed, and the previous one stays as a record
 * (supersede). Rewriting a single comment left nobody able to tell what had happened. A run with the same results as
 * the previous comment updates it, so pushing commits that change nothing visual does not fill the conversation.
 */
export async function publishRunReview(
  manifest: RunManifest,
  headSha: string,
  options: FlowOptions & {
    reportUrl?: string;
    questionsUrl?: string;
    comment?: boolean;
    images?: ImageOptions;
    /** For the links between comments. Default https://github.com */
    serverUrl?: string;
  },
): Promise<RunManifest> {
  const { ctx, botLogin, fetchImpl, log } = options;
  const sticky = await findStickyComment(ctx, COMMENT_MARKER, botLogin, fetchImpl);
  const decisions = sticky === null ? [] : decodeMetadata(sticky.body);
  // What the pull request says now counts, not what the runner knew when the tests started (a withdrawn approval).
  const undecided = manifest.checks.map((check) => {
    if (check.review?.decision === undefined) return check;
    const { decision: _, ...review } = check.review;
    return { ...check, review };
  });
  const checks = applyLedger(undecided, ledgerOf(decisions));
  const reviewed: RunManifest = { ...manifest, checks, summary: summarize(checks) };
  const status = reviewStatus(reviewed, statusOptions(options));
  await postCommitStatus(ctx, headSha, status, fetchImpl);
  log(`Commit status ${status.context}: ${status.state} — ${status.description}`);
  if (options.comment === false) return reviewed;
  const published = options.images
    ? await publishImages(reviewed, { ...options, images: options.images })
    : { urls: {}, actual: {} };
  const baselinesDir = options.images?.baselinesDir;
  const updatable = baselinesDir === undefined ? [] : updatableFrom(reviewed, baselinesDir, published.actual);
  // Re-read right before writing: a decision may have landed meanwhile.
  const latest = await findStickyComment(ctx, COMMENT_MARKER, botLogin, fetchImpl);
  const kept = latest === null ? decisions : decodeMetadata(latest.body);
  const previous = latest === null ? null : decodeReviewable(latest.body);
  const accepted = await inForce(latest === null ? [] : decodeAccepted(latest.body), headSha, options);
  const linkTo = (id: number) =>
    `${options.serverUrl ?? "https://github.com"}/${ctx.repository}/pull/${ctx.pullRequest}#issuecomment-${id}`;
  const bodyWith = (since: string) =>
    stickyBody(reviewed, headSha, kept, {
      ...(options.reportUrl ? { reportUrl: options.reportUrl } : {}),
      ...(options.questionsUrl ? { questionsUrl: options.questionsUrl } : {}),
      pullRequest: ctx.pullRequest,
      images: published.urls,
      updatable,
      since,
      accepted,
    });
  if (latest !== null && sameResults(previous, resultsOf(reviewed))) {
    await updateComment(ctx, latest.id, bodyWith(sinceBlockOf(latest.body)), fetchImpl);
    log(`Same results as before: pull request comment #${latest.id} updated`);
    return reviewed;
  }
  const since = latest === null ? "" : changesSince(previous, reviewed, linkTo(latest.id));
  const id = await createComment(ctx, bodyWith(since), fetchImpl);
  log(`Pull request comment created (#${id})`);
  if (latest !== null) await updateComment(ctx, latest.id, supersede(latest.body, linkTo(id)), fetchImpl);
  return reviewed;
}

export interface ReviewJobOptions extends Omit<FlowOptions, "ctx"> {
  ctx: Omit<GitHubContext, "pullRequest">;
  /** Let pull-request authors approve their own visual changes (eyeshine's default: yes). */
  allowSelfApproval: boolean;
  now?: () => Date;
  /**
   * Workflow file to start on the pull request branch after a baseline update (needs a workflow_dispatch trigger).
   * Without it, someone has to approve the pull_request runs that GitHub holds for the bot's commit.
   */
  dispatchWorkflow?: string;
}

/**
 * Records decisions in a sticky body: for every touched check, the review-state line and the boxes mirror its
 * decision (the chosen box stays ticked); then the heading, whose counts change too, and the decisions block.
 */
function recordInBody(
  body: string,
  touched: readonly string[],
  { entries, summary }: ReviewableBlock,
  merged: readonly PrDecision[],
): string {
  let next = body;
  for (const checkId of new Set(touched)) {
    const entry = entries.find((e) => e.checkId === checkId);
    if (entry === undefined) continue;
    const decision = decisionFor(entry, merged);
    next = setReviewState(next, checkId, reviewStateText(decision));
    next = setBoxes(
      next,
      checkId,
      decision?.action === "approve" || decision?.action === "reject" ? decision.action : null,
    );
  }
  if (summary !== undefined) next = setHeading(next, summaryWithDecisions(summary, entries, merged));
  return withMetadata(next, merged);
}

type Applied = { ok: true; reply: string; outcome: string } | { ok: false; error: string };

/**
 * Applies the review actions of one person to the sticky comment (shared by comments and review boxes): permission
 * rules, evidence-bound decisions, withdrawals (a box unticked), the updated comment and, when the tested commit is
 * the head, the review status.
 */
async function applyCommands(
  ctx: GitHubContext,
  person: string,
  commands: readonly ReviewCommand[],
  options: ReviewJobOptions,
  withdraw: readonly string[] = [],
): Promise<Applied> {
  const { botLogin, fetchImpl } = options;
  const pr = await getPullRequest(ctx, fetchImpl);
  if (pr.state !== "open") return { ok: false, error: "The pull request is closed." };
  const permission = await fetchPermission(ctx, person, fetchImpl);
  // Withdrawing a decision only makes the review stricter: it needs the same rights as a rejection.
  const decided = commands.flatMap(({ action }) => (action === "undo" ? [] : [action]));
  const actions = [...decided, ...(withdraw.length > 0 ? (["reject"] as const) : [])];
  for (const action of actions) {
    const allowed = canReview({
      commenter: person,
      permission,
      prAuthor: pr.author,
      allowSelfApproval: options.allowSelfApproval,
      action,
    });
    if (!allowed.ok) return { ok: false, error: allowed.reason };
  }
  const sticky = await findStickyComment(ctx, COMMENT_MARKER, botLogin, fetchImpl);
  const block = sticky === null ? null : decodeReviewable(sticky.body);
  if (sticky === null || block === null) {
    return { ok: false, error: "There are no eyeshine results on this pull request yet." };
  }
  const at = (options.now?.() ?? new Date()).toISOString();
  let decisions = decodeMetadata(sticky.body);
  const touched: string[] = [];
  const replies: string[] = [];
  let count = 0;
  for (const command of commands) {
    const plan = planReview({ command, reviewable: block.entries, decisions, by: person, at });
    if (!plan.ok) return { ok: false, error: plan.error };
    decisions = mergeDecisions(decisions, plan.added);
    touched.push(...plan.added.map((d) => d.checkId));
    count += plan.added.length;
    replies.push(replyFor(person, plan, command.reason !== undefined));
  }
  const withdrawn: string[] = [];
  for (const checkId of withdraw) {
    const entry = block.entries.find((e) => e.checkId === checkId);
    if (entry === undefined || decisionFor(entry, decisions) === undefined) continue;
    decisions = decisions.filter(
      (d) =>
        !(
          d.checkId === checkId &&
          d.evidenceHash === entry.evidenceHash &&
          (d.action === "approve" || d.action === "reject")
        ),
    );
    withdrawn.push(checkId);
  }
  if (withdrawn.length > 0) {
    touched.push(...withdrawn);
    replies.push(`@${person} Withdrew the decision on ${withdrawn.map((id) => `\`${id}\``).join(", ")}`);
  }
  if (touched.length === 0) return { ok: false, error: "Nothing to change." };
  await updateComment(ctx, sticky.id, recordInBody(sticky.body, touched, block, decisions), fetchImpl);
  let note: string;
  if (block.sha === pr.headSha) {
    const status = statusFromReview(block.entries, decisions, statusOptions(options));
    await postCommitStatus(ctx, pr.headSha, status, fetchImpl);
    note = `Status: ${status.state} — ${status.description}`;
  } else {
    note =
      "The latest commit has not been tested yet; its run will apply this decision if the evidence is unchanged.";
  }
  const summary = [
    count > 0 ? `Recorded ${count} decision(s).` : "",
    withdrawn.length > 0 ? `Withdrew ${withdrawn.length}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return { ok: true, reply: `${replies.join("\n\n")}\n\n${note}`, outcome: `${summary} ${note}` };
}

type Writer = { sticky: StickyComment; branch: PullRequestBranch };

/** What every commit of baselines needs: an open pull request, a person who may do it and results to work on. */
async function openForBaselines(
  ctx: GitHubContext,
  person: string,
  options: ReviewJobOptions,
): Promise<{ ok: true; on: Writer } | { ok: false; error: string }> {
  const { botLogin, fetchImpl } = options;
  const pr = await getPullRequest(ctx, fetchImpl);
  if (pr.state !== "open") return { ok: false, error: "The pull request is closed." };
  const allowed = canReview({
    commenter: person,
    permission: await fetchPermission(ctx, person, fetchImpl),
    prAuthor: pr.author,
    allowSelfApproval: options.allowSelfApproval,
    action: "update",
  });
  if (!allowed.ok) return { ok: false, error: allowed.reason };
  const sticky = await findStickyComment(ctx, COMMENT_MARKER, botLogin, fetchImpl);
  if (sticky === null) return { ok: false, error: "There are no eyeshine results on this pull request yet." };
  return { ok: true, on: { sticky, branch: await getPullRequestBranch(ctx, fetchImpl) } };
}

/**
 * Gives the new commit a pending review status and gets it tested. GitHub never starts the workflows of a commit made
 * with GITHUB_TOKEN by itself: `dispatchWorkflow`, when configured, is started here; otherwise a person approves them.
 * Returns what to say in the title of the comment and in the reply.
 */
async function testCommit(
  ctx: GitHubContext,
  commit: string,
  branch: string,
  what: string,
  options: ReviewJobOptions,
): Promise<{ next: string; rerun: string }> {
  let next = "approve the workflows to test it";
  let rerun =
    "GitHub does not start the workflows of a commit made by a bot: press **Approve workflows to run** at the end of " +
    "this pull request to test it.";
  if (options.dispatchWorkflow !== undefined) {
    try {
      await dispatchWorkflow(ctx, options.dispatchWorkflow, branch, undefined, options.fetchImpl);
      next = "the visual tests are running";
      rerun = `The visual tests are running again (\`${options.dispatchWorkflow}\`).`;
    } catch (error) {
      next = "run the visual tests again";
      rerun = `Could not start the visual tests (${errorText(error)}): re-run them from the Actions tab.`;
    }
  }
  const status = {
    state: "pending" as const,
    description: `${what}: ${next}`,
    context: options.statusContext ?? "eyeshine/review",
    ...(options.targetUrl ? { target_url: options.targetUrl } : {}),
  };
  await postCommitStatus(ctx, commit, status, options.fetchImpl);
  return { next, rerun };
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Commits accepted captures as baselines on the pull request branch (`/eyeshine update <ids>` or the update box):
 * write access, same-repository branch, results of the current head (planUpdate). The captures are already in the
 * repository (images branch), so the commit reuses their blobs. The comment remembers what each one replaced
 * (accepted.ts), so it can be taken back, and forgets an earlier approval or rejection of the same differences.
 * @param botBody the bot's own comment text to update (for box edits: the body before the edit).
 */
async function applyUpdate(
  ctx: GitHubContext,
  person: string,
  checkIds: readonly string[],
  options: ReviewJobOptions,
  botBody?: string,
): Promise<Applied> {
  const { fetchImpl } = options;
  const open = await openForBaselines(ctx, person, options);
  if (!open.ok) return open;
  const { sticky, branch } = open.on;
  const body = botBody ?? sticky.body;
  const plan = planUpdate({
    checkIds,
    block: decodeUpdatable(body),
    branch,
    by: person,
    pullRequest: ctx.pullRequest ?? 0,
  });
  if (!plan.ok) return { ok: false, error: plan.error };
  let commit: string;
  const replaced: Array<Omit<AcceptedBaseline, "commit">> = [];
  try {
    for (const entry of plan.entries) {
      const blob = await blobShaAt(ctx, entry.actual.commit, entry.actual.path, fetchImpl);
      const previous = await blobShaOrNull(ctx, branch.headSha, entry.baselinePath, fetchImpl);
      replaced.push({ ...entry, blob, previous, by: person });
    }
    const files = replaced.map(({ baselinePath, blob }) => ({ path: baselinePath, blobSha: blob }));
    commit = await commitBaselines(ctx, branch.headRef, branch.headSha, files, plan.message, fetchImpl);
  } catch (error) {
    return { ok: false, error: `The baselines were not committed: ${errorText(error)}` };
  }
  const short = commit.slice(0, 7);
  const { next, rerun } = await testCommit(ctx, commit, branch.headRef, "New baseline committed", options);
  const accepted = new Set(plan.entries.map((entry) => entry.checkId));
  let after = body;
  for (const checkId of accepted) {
    after = markUpdated(unlist(after, checkId), checkId, `committed in ${short} by \`${person}\``);
    after = setReviewState(setBoxes(after, checkId, null), checkId, newBaselineStateText(person));
  }
  after = withMetadata(after, withoutDecisions(after, accepted));
  after = withAccepted(after, [...decodeAccepted(body), ...replaced.map((entry) => ({ ...entry, commit }))]);
  // The commit only holds these baselines, so the other captures are still valid: more can be accepted without waiting.
  const others = decodeUpdatable(body)?.entries.filter((entry) => !accepted.has(entry.checkId)) ?? [];
  after = withUpdatable(after, { sha: commit, entries: others });
  await updateComment(ctx, sticky.id, setBaselineTitle(after, `new baseline committed: ${next}`), fetchImpl);
  const list = plan.entries.map((e) => `- \`${e.checkId}\` → \`${e.baselinePath}\``).join("\n");
  const back = `A mistake? Untick the box, or comment \`/eyeshine undo ${plan.entries[0]?.checkId}\`.`;
  return {
    ok: true,
    reply: `@${person} Committed ${plan.entries.length} new baseline(s) to \`${branch.headRef}\` (${short}):\n${list}\n\n${rerun}\n\n${back}`,
    outcome: `Committed ${plan.entries.length} baseline(s) in ${short}. ${rerun}`,
  };
}

/** The decisions of a comment without those about the current differences of `checkIds`. */
function withoutDecisions(body: string, checkIds: ReadonlySet<string>): PrDecision[] {
  const entries = decodeReviewable(body)?.entries.filter((entry) => checkIds.has(entry.checkId)) ?? [];
  return decodeMetadata(body).filter(
    (d) => !entries.some((entry) => entry.checkId === d.checkId && entry.evidenceHash === d.evidenceHash),
  );
}

/**
 * Takes back baselines accepted from the pull request (the box unticked, or `/eyeshine undo <ids>`): one commit puts
 * the previous picture back, or deletes the file when there was none, and the tests run again. Refused when the file is
 * not the accepted capture any more, because somebody else's change would be lost. When the check is still in the
 * results of the comment, its boxes are available again.
 * @param botBody as in applyUpdate.
 */
async function applyUndo(
  ctx: GitHubContext,
  person: string,
  checkIds: readonly string[],
  options: ReviewJobOptions,
  botBody?: string,
): Promise<Applied> {
  const { fetchImpl } = options;
  const open = await openForBaselines(ctx, person, options);
  if (!open.ok) return open;
  const { sticky, branch } = open.on;
  const body = botBody ?? sticky.body;
  const accepted = decodeAccepted(body);
  const undone: AcceptedBaseline[] = [];
  let commit: string;
  try {
    for (const checkId of new Set(checkIds)) {
      const entry = lastAccepted(accepted, checkId);
      if (entry === undefined) return { ok: false, error: `Nothing to undo for \`${checkId}\`.` };
      if ((await blobShaOrNull(ctx, branch.headSha, entry.baselinePath, fetchImpl)) !== entry.blob) {
        const error = `The baseline of \`${checkId}\` changed after it was accepted: change it with a commit.`;
        return { ok: false, error };
      }
      undone.push(entry);
    }
    const files = undone.map(({ baselinePath, previous }) => ({ path: baselinePath, blobSha: previous }));
    const list = undone.map((entry) => `- ${entry.checkId}`).join("\n");
    const message = `eyeshine: undo ${undone.length} new baseline(s)\n\n${list}\n\nRequested by @${person} in #${ctx.pullRequest}.`;
    commit = await commitBaselines(ctx, branch.headRef, branch.headSha, files, message, fetchImpl);
  } catch (error) {
    return { ok: false, error: `The previous baselines were not restored: ${errorText(error)}` };
  }
  const short = commit.slice(0, 7);
  const { next, rerun } = await testCommit(
    ctx,
    commit,
    branch.headRef,
    "Previous baseline restored",
    options,
  );
  const here = new Set(tickedUpdates(body));
  const reviewable = decodeReviewable(body)?.entries ?? [];
  const block = decodeUpdatable(body);
  const again: UpdatableEntry[] = [];
  let after = body;
  for (const entry of undone) {
    const { checkId, status, baselinePath, actual } = entry;
    after = unlist(after, checkId);
    if (!here.has(checkId)) continue;
    after = markUpdated(after, checkId, null);
    const target = reviewable.find((e) => e.checkId === checkId);
    if (target)
      after = setReviewState(after, checkId, reviewStateText(decisionFor(target, decodeMetadata(body))));
    again.push({ checkId, status, baselinePath, actual });
  }
  after = withAccepted(
    after,
    accepted.filter((entry) => !undone.includes(entry)),
  );
  // As after accepting: results of the head before this commit are still valid.
  if (block !== null && block.sha === branch.headSha)
    after = withUpdatable(after, { sha: commit, entries: [...block.entries, ...again] });
  await updateComment(
    ctx,
    sticky.id,
    setBaselineTitle(after, `previous baseline restored: ${next}`),
    fetchImpl,
  );
  const ids = undone.map((entry) => `\`${entry.checkId}\``).join(", ");
  return {
    ok: true,
    reply: `@${person} Restored the previous baseline of ${ids} in \`${branch.headRef}\` (${short}).\n\n${rerun}`,
    outcome: `Restored ${undone.length} baseline(s) in ${short}. ${rerun}`,
  };
}

/** `/eyeshine undo <ids>`: withdraws the decision on the current results or, without one, takes back the baseline. */
async function undoCommand(
  ctx: GitHubContext,
  person: string,
  checkIds: readonly string[],
  options: ReviewJobOptions,
): Promise<Applied> {
  const sticky = await findStickyComment(ctx, COMMENT_MARKER, options.botLogin, options.fetchImpl);
  const decisions = sticky === null ? [] : decodeMetadata(sticky.body);
  const reviewable = sticky === null ? [] : (decodeReviewable(sticky.body)?.entries ?? []);
  const decided = checkIds.filter((id) =>
    reviewable.some((entry) => entry.checkId === id && decisionFor(entry, decisions) !== undefined),
  );
  const baselines = checkIds.filter((id) => !decided.includes(id));
  const results: Applied[] = [];
  if (decided.length > 0) results.push(await applyCommands(ctx, person, [], options, decided));
  if (baselines.length > 0) results.push(await applyUndo(ctx, person, baselines, options));
  return joinResults(results);
}

/** One answer for several steps: the first error wins, and says what was done before it. */
function joinResults(results: readonly Applied[]): Applied {
  const done = results.filter((result): result is Extract<Applied, { ok: true }> => result.ok);
  const failed = results.find((result) => !result.ok);
  if (failed !== undefined && !failed.ok)
    return done.length === 0 ? failed : { ok: false, error: `${failed.error} (done: ${done[0]?.outcome})` };
  return {
    ok: true,
    reply: done.map((result) => result.reply).join("\n\n"),
    outcome: done.map((result) => result.outcome).join(" "),
  };
}

/** Comment job, `created` comments: `/eyeshine approve|reject|update|undo …`. */
export async function handleReviewComment(event: unknown, options: ReviewJobOptions): Promise<string> {
  const parsed = parseCommentEvent(event);
  if (!parsed.ok) return parsed.reason;
  const { comment } = parsed;
  const command = parseReviewCommand(comment.body);
  if (command === null) return "No eyeshine command in the comment";
  // Never react to the bot's own comments (its help text quotes the commands).
  if (comment.commenter.toLowerCase() === options.botLogin.toLowerCase())
    return "Ignoring the bot's own comment";
  const ctx: GitHubContext = { ...options.ctx, pullRequest: comment.prNumber };
  let result: Applied;
  if (!command.ok) result = { ok: false, error: command.error };
  else if (command.command.action === "update")
    result = await applyUpdate(
      ctx,
      comment.commenter,
      command.command.checkIds === "all-pending" ? [] : command.command.checkIds,
      options,
    );
  else if (command.command.action === "undo")
    result = await undoCommand(
      ctx,
      comment.commenter,
      command.command.checkIds === "all-pending" ? [] : command.command.checkIds,
      options,
    );
  else result = await applyCommands(ctx, comment.commenter, [command.command], options);
  await addReaction(ctx, comment.commentId, result.ok ? "+1" : "confused", options.fetchImpl);
  if (!result.ok) {
    await createComment(
      ctx,
      replyFor(comment.commenter, { ok: false, error: result.error }),
      options.fetchImpl,
    );
    return `Refused: ${result.error}`;
  }
  await createComment(ctx, result.reply, options.fetchImpl);
  return result.outcome;
}

/**
 * Comment job, `edited` comments: review boxes changed in the bot's sticky comment. Ticking a box decides (switching
 * from Approve to Reject replaces the decision and unticks the other box); unticking the chosen box withdraws the
 * decision. Unticking an accepted baseline, or ticking another box of its check, takes the baseline back. The trusted
 * state is the body BEFORE the edit (written by the bot); only the boxes are read from the
 * edited body.
 */
export async function handleReviewEdit(event: unknown, options: ReviewJobOptions): Promise<string> {
  const parsed = parseCommentEditEvent(event);
  if (!parsed.ok) return parsed.reason;
  const { edit } = parsed;
  const { botLogin, fetchImpl } = options;
  if (edit.author.toLowerCase() !== botLogin.toLowerCase() || !edit.previousBody.includes(COMMENT_MARKER)) {
    return "Not the eyeshine comment";
  }
  if (edit.editor.toLowerCase() === botLogin.toLowerCase()) return "Ignoring the bot's own edit";
  const changes = newlyTicked(edit.previousBody, edit.body);
  const ticked = new Set([...changes.approve, ...changes.reject, ...changes.conflicts]);
  const withdraw = [...new Set(newlyUnticked(edit.previousBody, edit.body).map((b) => b.checkId))].filter(
    (id) => !ticked.has(id),
  );
  const updates = newlyTickedUpdates(edit.previousBody, edit.body);
  // Baselines to take back: unticked in the results or in the list, or replaced by another decision on their check.
  const wasAccepted = tickedUpdates(edit.previousBody);
  const stillAccepted = new Set(tickedUpdates(edit.body));
  const undo = [
    ...wasAccepted.filter((id) => !stillAccepted.has(id) || ticked.has(id)),
    ...newlyUntickedAccepted(edit.previousBody, edit.body),
  ];
  if (ticked.size + withdraw.length + updates.length + undo.length === 0) return "No review box changed";
  const ctx: GitHubContext = { ...options.ctx, pullRequest: edit.prNumber };
  // Puts back the bot's own text: the edit may have changed more than the boxes.
  const restore = () => updateComment(ctx, edit.commentId, edit.previousBody, fetchImpl);
  const current = await findStickyComment(ctx, COMMENT_MARKER, botLogin, fetchImpl);
  if (current?.id !== edit.commentId) {
    // The bot already rewrote that comment (supersede): do not put its boxes back.
    const error = "There are newer results in this pull request: decide on those.";
    await createComment(ctx, replyFor(edit.editor, { ok: false, error }), fetchImpl);
    return `Refused: ${error}`;
  }
  let result: Applied;
  let unchanged = true;
  const others = [...ticked, ...withdraw].filter((id) => !undo.includes(id));
  if ([updates, undo, others].filter((kind) => kind.length > 0).length > 1) {
    result = { ok: false, error: "Change one box at a time: nothing was recorded." };
  } else if (updates.length > 0) {
    result = await applyUpdate(ctx, edit.editor, updates, options, edit.previousBody);
  } else if (changes.conflicts.length > 0) {
    const ids = changes.conflicts.map((id) => `\`${id}\``).join(", ");
    result = { ok: false, error: `Approve and Reject were both ticked for ${ids}; nothing was recorded.` };
  } else {
    await restore();
    const commands: ReviewCommand[] = [];
    if (changes.approve.length > 0) commands.push({ action: "approve", checkIds: changes.approve });
    if (changes.reject.length > 0) commands.push({ action: "reject", checkIds: changes.reject });
    const undone =
      undo.length > 0 ? await applyUndo(ctx, edit.editor, undo, options, edit.previousBody) : undefined;
    unchanged = !undone?.ok;
    const results = undone === undefined ? [] : [undone];
    if (commands.length + withdraw.length > 0 && undone?.ok !== false)
      results.push(await applyCommands(ctx, edit.editor, commands, options, withdraw));
    result = joinResults(results);
  }
  if (!result.ok) {
    if (unchanged) await restore();
    await createComment(ctx, replyFor(edit.editor, { ok: false, error: result.error }), fetchImpl);
    return `Refused: ${result.error}`;
  }
  await createComment(ctx, result.reply, fetchImpl);
  return result.outcome;
}
