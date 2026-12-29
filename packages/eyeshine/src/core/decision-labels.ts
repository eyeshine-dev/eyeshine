import type { ReviewDecision } from "./schema/manifest";

/**
 * What a person can decide about a change, in the words of the pull-request comment and of the review UI. Each label
 * says what happens to the baseline: in other tools "approve" always replaces it, here only `update` does.
 */
export const DECISION_LABELS: Readonly<Record<ReviewDecision["action"], string>> = {
  update: "Approve and make it the new baseline",
  approve: "Approve only this time, keep the current baseline",
  reject: "Reject, it is a bug",
};
