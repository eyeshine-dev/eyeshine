// Human review decisions. A decision is bound to the evidence it was made on (`review.evidenceHash`: the baseline and
// the differences, see evidence.ts), so it never carries over to other differences. Decisions are recorded in a local ledger
// (`<outputDir>/reviews.json`) that later runs consult: the same check with the same evidence keeps its decision.
// Only people decide: neither the AI reviewer nor automated agents call these functions.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { hashParts } from "./hash";
import { baseCheckId } from "./naming";
import {
  type CheckResult,
  type ReviewDecision,
  ReviewDecisionSchema,
  type RunManifest,
} from "./schema/manifest";
import { summarize } from "./summary";

export type ReviewAction = ReviewDecision["action"];

export interface DecisionInput {
  action: ReviewAction;
  /** Who decides (a person). */
  by: string;
  reason?: string;
  /** ISO-8601; default now. */
  at?: string;
}

/** Statuses each action applies to. */
const ALLOWED: Record<ReviewAction, readonly CheckResult["status"][]> = {
  approve: ["ai-rescued"],
  reject: ["ai-rescued"],
  update: ["ai-rescued", "ai-rejected", "failed"],
};

/** Evidence of a check that had no baseline to compare with: its capture can still become the first one. */
const NO_BASELINE = hashParts(["eyeshine-no-baseline"]);
const evidenceOf = (check: CheckResult): string | undefined =>
  check.review?.evidenceHash ?? (check.baseline.source === "none" ? NO_BASELINE : undefined);

/**
 * Validates that `action` applies to `check` and returns the decision bound to its evidence.
 * - approve / reject: only AI-rescued checks (the AI said "equivalent", a person confirms or overrules it);
 * - update: AI-rescued, AI-rejected or failed checks with an actual capture (the new capture becomes the baseline).
 * @throws {Error} with a user-facing message when the action does not apply.
 */
export function makeDecision(check: CheckResult, input: DecisionInput): ReviewDecision {
  const by = input.by.trim();
  if (by === "") throw new Error("A review decision needs the name of the person who makes it");
  if (!ALLOWED[input.action].includes(check.status)) {
    const allowed = ALLOWED[input.action].join(", ");
    throw new Error(
      `Cannot ${input.action} "${check.id}": its status is ${check.status} (allowed: ${allowed})`,
    );
  }
  const evidenceHash = evidenceOf(check);
  if (evidenceHash === undefined)
    throw new Error(`Cannot ${input.action} "${check.id}": it has no comparison evidence`);
  if (input.action === "update" && check.artifacts.actual === undefined) {
    throw new Error(`Cannot update "${check.id}": the run has no actual capture for it`);
  }
  const reason = input.reason?.trim();
  return ReviewDecisionSchema.parse({
    action: input.action,
    by,
    at: input.at ?? new Date().toISOString(),
    ...(reason ? { reason } : {}),
    evidenceHash,
  });
}

/**
 * Returns a copy of the manifest with `decision` attached to the check `checkId` and the summary recomputed.
 * @throws {Error} when the check does not exist or the decision's evidence differs from the check's.
 */
export function applyDecision(manifest: RunManifest, checkId: string, decision: ReviewDecision): RunManifest {
  const index = manifest.checks.findIndex((c) => c.id === checkId);
  const check = manifest.checks[index];
  if (check === undefined) throw new Error(`No check "${checkId}" in run ${manifest.run.id}`);
  const { evidenceHash } = decision;
  if (evidenceOf(check) !== evidenceHash) {
    throw new Error(`The decision for "${checkId}" was made on different evidence`);
  }
  const checks = manifest.checks.slice();
  checks[index] = { ...check, review: { required: false, evidenceHash, ...check.review, decision } };
  return { ...manifest, checks, summary: summarize(checks) };
}

/** Check ids of AI-rescued checks that require a review and have no decision, in manifest order. */
export function pendingReviews(manifest: RunManifest): string[] {
  return manifest.checks
    .filter(
      (c) => c.status === "ai-rescued" && c.review?.required === true && c.review.decision === undefined,
    )
    .map((c) => c.id);
}

// ---------------------------------------------------------------------------------------------------------------
// Ledger

export const ReviewLedgerSchema = z.object({
  version: z.literal(1),
  decisions: z.array(ReviewDecisionSchema.extend({ checkId: z.string().min(1) })),
});
export type ReviewLedger = z.infer<typeof ReviewLedgerSchema>;

/** Absolute path of the ledger. */
export function ledgerPath(rootDir: string, outputDir: string): string {
  return join(resolve(rootDir, outputDir), "reviews.json");
}

/** Reads the ledger; an empty ledger when the file does not exist. */
export async function readLedger(rootDir: string, outputDir: string): Promise<ReviewLedger> {
  try {
    return ReviewLedgerSchema.parse(JSON.parse(await readFile(ledgerPath(rootDir, outputDir), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, decisions: [] };
    throw error;
  }
}

/**
 * Records decisions in the ledger (atomic write). A decision replaces an earlier one for the same check and
 * evidence; decisions for other evidence are kept (a screen can flip between two states).
 */
export async function recordDecisions(
  rootDir: string,
  outputDir: string,
  entries: ReadonlyArray<{ checkId: string; decision: ReviewDecision }>,
): Promise<void> {
  const ledger = await readLedger(rootDir, outputDir);
  for (const { checkId, decision } of entries) {
    ledger.decisions = ledger.decisions.filter(
      (d) => !(d.checkId === checkId && d.evidenceHash === decision.evidenceHash),
    );
    ledger.decisions.push({ checkId, ...decision });
  }
  const file = ledgerPath(rootDir, outputDir);
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(ledger, null, 2)}\n`);
  await rename(tmp, file);
}

/**
 * Attaches recorded decisions to the checks they were made on: same check id (with or without the project), same
 * evidence hash, review required and no decision yet. `update` decisions are not carried over (the baseline already changed). Returns new objects
 * for the checks that changed.
 */
export function applyLedger(checks: readonly CheckResult[], ledger: ReviewLedger): CheckResult[] {
  return checks.map((check) => {
    const review = check.review;
    if (review === undefined || review.required !== true || review.decision !== undefined) return check;
    let match: ReviewDecision | undefined;
    for (const entry of ledger.decisions) {
      if (
        (entry.checkId !== check.id && entry.checkId !== baseCheckId(check)) ||
        entry.evidenceHash !== review.evidenceHash ||
        entry.action === "update"
      ) {
        continue;
      }
      const { checkId: _checkId, ...decision } = entry;
      match = decision; // the last matching decision wins
    }
    return match === undefined ? check : { ...check, review: { ...review, decision: match } };
  });
}
