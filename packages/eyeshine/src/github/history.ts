// One comment per run: what changed since the previous results, and how the previous comment looks from then on.
import { COMMENT_MARKER } from "../core/markdown-summary";
import type { RunManifest } from "../core/schema/manifest";
import { withoutList } from "./accepted";
import type { ReviewableBlock, RunResult } from "./reviewable";

/** Marks the comment of an earlier run: it keeps its results, but nothing can be decided in it. */
export const SUPERSEDED_MARKER = "<!-- eyeshine:superseded -->";
export const HELP_START = "<!-- eyeshine:help -->";
export const HELP_END = "<!-- /eyeshine:help -->";
const SINCE_START = "<!-- eyeshine:since -->";
const SINCE_END = "<!-- /eyeshine:since -->";

/** Changes listed in a comment. */
const MAX_CHANGES = 10;

/**
 * True when a run says the same as the previous comment: the same checks, with the same status and the same
 * differences. Such a run updates the comment instead of adding one. False when either side has no results to compare.
 */
export function sameResults(previous: ReviewableBlock | null, results: RunResult[] | undefined): boolean {
  if (previous?.results === undefined || results === undefined) return false;
  const text = (list: RunResult[]) => JSON.stringify(list.map((r) => [r.id, r.status, r.evidenceHash ?? ""]));
  return text(previous.results) === text(results);
}

/**
 * What changed since the previous results, for the new comment: a list with one line per check whose status or
 * differences changed, at most MAX_CHANGES. "" when the previous comment has no results to compare.
 */
export function changesSince(previous: ReviewableBlock | null, manifest: RunManifest, url: string): string {
  if (previous?.results === undefined) return "";
  const before = new Map(previous.results.map((result) => [result.id, result]));
  const ids = new Set(manifest.checks.map((check) => check.id));
  const lines: string[] = [];
  for (const check of manifest.checks) {
    const old = before.get(check.id);
    const was = old?.status ?? "passed";
    if (was !== check.status) lines.push(`- \`${check.id}\`: ${was} → **${check.status}**`);
    else if (old !== undefined && old.evidenceHash !== check.review?.evidenceHash)
      lines.push(`- \`${check.id}\`: still ${check.status}, with other differences`);
  }
  for (const { id, status } of previous.results)
    if (!ids.has(id)) lines.push(`- \`${id}\`: ${status} → not in this run`);
  if (lines.length === 0) return "";
  const shown = lines.slice(0, MAX_CHANGES);
  if (lines.length > shown.length) shown.push(`- … and ${lines.length - shown.length} more`);
  return [SINCE_START, `**Since the [previous results](${url}):**`, "", ...shown, SINCE_END].join("\n");
}

/** The changesSince block of a comment, to keep it when a run with the same results updates that comment. */
export function sinceBlockOf(body: string): string {
  const start = body.indexOf(SINCE_START);
  const end = body.indexOf(SINCE_END, start);
  return start === -1 || end === -1 ? "" : body.slice(start, end + SINCE_END.length);
}

/**
 * The comment of an earlier run once there are newer results in `nextUrl`. Its results, pictures and decisions stay as
 * they were, so the conversation tells what happened; it says where the next results are, and nothing can be decided in
 * it any more:
 * - the marker becomes SUPERSEDED_MARKER; the blocks with state, the help and the list of accepted baselines go;
 * - ticked boxes become text and the others disappear; a check without a decision says so;
 * - what was "waiting for the visual tests" is not waiting any more.
 */
export function supersede(body: string, nextUrl: string): string {
  const help = new RegExp(`${HELP_START}[\\s\\S]*?${HELP_END}(\\r?\\n)?`, "g");
  return withoutList(body)
    .replace(COMMENT_MARKER, SUPERSEDED_MARKER)
    .replace(/<!-- eyeshine:(?:decisions|reviewable|updatable|accepted-baselines) [^>]*-->(\r?\n)?/g, "")
    .replace(help, "")
    .replace(/^- \[ \] .*<!-- eyeshine:(?:update|approve|reject):.*(?:\r?\n|$)/gm, "")
    .replace(/^- \[x\] (.*?) <!-- eyeshine:(?:update|approve|reject):.*? -->(.*)$/gm, "- ☑ $1$2")
    .replace(/^(\*\*Review:\*\* )⏳ awaiting review/gm, "$1nobody decided on these results")
    .replace(/ <!-- eyeshine:state:.*? -->/g, "")
    .replace(/^(## eyeshine — 🔄 (?:new baseline committed|previous baseline restored)).*$/m, "$1")
    .replace(
      /^(## eyeshine — .*)$/m,
      (title) => `${title}\n\n> Results of an earlier run. [See the next ones](${nextUrl}).`,
    )
    .replace(/(\r?\n){3,}/g, "\n\n")
    .trimEnd();
}
