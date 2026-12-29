// Checks that can be approved or rejected from the pull request, carried in the sticky comment so the comment
// workflow never needs the run artifacts (it must not check out or run pull-request code). The block records the
// commit the run tested, so a review never turns a newer commit green.
import { z } from "zod";
import {
  type CheckResult,
  CheckStatusSchema,
  type RunManifest,
  type RunSummary,
  RunSummarySchema,
} from "../core/schema/manifest";

export interface ReviewableEntry {
  checkId: string;
  /** review.evidenceHash of the check (sha256, 64 hex chars). */
  evidenceHash: string;
}

/** What a run said about a check that did not simply pass: enough to compare two runs. */
export interface RunResult {
  id: string;
  status: CheckResult["status"];
  /** review.evidenceHash, when the check has one. */
  evidenceHash?: string;
}

export interface ReviewableBlock {
  /** Head commit of the pull request that the run tested. */
  sha: string;
  entries: ReviewableEntry[];
  /** Counts of the run, to rewrite the heading of the comment after a decision. */
  summary?: RunSummary;
  /** Results of the run (resultsOf), to compare them with the next one; left out when there are too many. */
  results?: RunResult[];
}

export const REVIEWABLE_PREFIX = "<!-- eyeshine:reviewable ";
export const REVIEWABLE_SUFFIX = " -->";

/** A comment holds 65,536 characters: with more results than this, runs are not compared. */
const MAX_RESULTS = 100;

/** Schema of the decoded payload. */
export const ReviewablePayloadSchema = z
  .object({
    version: z.literal(1),
    sha: z.string().regex(/^[0-9a-f]{40}$|^[0-9a-f]{64}$/),
    entries: z
      .array(
        z
          .object({ checkId: z.string().min(1).max(500), evidenceHash: z.string().regex(/^[0-9a-f]{64}$/) })
          .strict(),
      )
      .max(1000),
    summary: RunSummarySchema.optional(),
    results: z
      .array(
        z
          .object({
            id: z.string().min(1).max(500),
            status: CheckStatusSchema,
            evidenceHash: z
              .string()
              .regex(/^[0-9a-f]{64}$/)
              .optional(),
          })
          .strict(),
      )
      .max(MAX_RESULTS)
      .optional(),
  })
  .strict();

/**
 * Checks with status "ai-rescued", `review.required === true` and a `review.evidenceHash`, in manifest order, whether
 * or not they already have a decision.
 */
export function reviewableFrom(manifest: RunManifest): ReviewableEntry[] {
  return manifest.checks.flatMap((c) =>
    c.status === "ai-rescued" && c.review?.required === true && c.review.evidenceHash
      ? [{ checkId: c.id, evidenceHash: c.review.evidenceHash }]
      : [],
  );
}

/** The checks of a run that are not `passed`, sorted by id; undefined when there are more than MAX_RESULTS. */
export function resultsOf(manifest: RunManifest): RunResult[] | undefined {
  const results = manifest.checks
    .filter((check) => check.status !== "passed")
    .map(({ id, status, review }) => ({
      id,
      status,
      ...(review?.evidenceHash ? { evidenceHash: review.evidenceHash } : {}),
    }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  return results.length > MAX_RESULTS ? undefined : results;
}

/**
 * `<!-- eyeshine:reviewable <payload> -->` where payload is the base64url encoding (Buffer "base64url") of
 * `JSON.stringify({ version: 1, sha: block.sha, entries, summary?, results? })`, each entry written as `{ checkId,
 * evidenceHash }` (no other keys).
 */
export function encodeReviewable(block: ReviewableBlock): string {
  const payload = {
    version: 1,
    sha: block.sha,
    entries: block.entries.map((e) => ({ checkId: e.checkId, evidenceHash: e.evidenceHash })),
    ...(block.summary !== undefined ? { summary: block.summary } : {}),
    ...(block.results !== undefined ? { results: block.results } : {}),
  };
  return `${REVIEWABLE_PREFIX}${Buffer.from(JSON.stringify(payload)).toString("base64url")}${REVIEWABLE_SUFFIX}`;
}

/**
 * The block in the LAST `REVIEWABLE_PREFIX … REVIEWABLE_SUFFIX` occurrence of a comment body, as `{ sha, entries,
 * summary?, results? }`.
 * Returns null when there is none, when the payload has characters outside /^[A-Za-z0-9_-]*$/, is not JSON, or fails
 * ReviewablePayloadSchema.
 */
export function decodeReviewable(body: string): ReviewableBlock | null {
  const start = body.lastIndexOf(REVIEWABLE_PREFIX);
  if (start === -1) return null;
  const end = body.indexOf(REVIEWABLE_SUFFIX, start + REVIEWABLE_PREFIX.length);
  if (end === -1) return null;
  const payload = body.slice(start + REVIEWABLE_PREFIX.length, end);
  if (!/^[A-Za-z0-9_-]*$/.test(payload)) return null;
  try {
    const parsed = ReviewablePayloadSchema.parse(
      JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
    );
    return {
      sha: parsed.sha,
      entries: parsed.entries,
      ...(parsed.summary !== undefined ? { summary: parsed.summary } : {}),
      ...(parsed.results !== undefined ? { results: parsed.results as RunResult[] } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Comment body with every reviewable block removed (prefix up to the next suffix, plus a following "\r\n" or "\n"),
 * trimmed at the end, then "\n\n" + encodeReviewable(block) appended — or just encodeReviewable(block) when the
 * remaining text is empty. Other blocks (e.g. `<!-- eyeshine:decisions … -->`) are kept as they are.
 */
export function withReviewable(body: string, block: ReviewableBlock): string {
  let text = body;
  let start = text.indexOf(REVIEWABLE_PREFIX);
  while (start !== -1) {
    const suffix = text.indexOf(REVIEWABLE_SUFFIX, start + REVIEWABLE_PREFIX.length);
    if (suffix === -1) break;
    let end = suffix + REVIEWABLE_SUFFIX.length;
    if (text.startsWith("\r\n", end)) end += 2;
    else if (text.startsWith("\n", end)) end += 1;
    text = text.slice(0, start) + text.slice(end);
    start = text.indexOf(REVIEWABLE_PREFIX);
  }
  const rest = text.trimEnd();
  return rest === "" ? encodeReviewable(block) : `${rest}\n\n${encodeReviewable(block)}`;
}
