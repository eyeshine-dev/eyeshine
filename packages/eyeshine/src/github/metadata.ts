// Review decisions carried in the sticky pull-request comment, so CI re-runs honour approvals made in the PR.
import { type ReviewLedger, ReviewLedgerSchema } from "../core/review";

export type PrDecision = ReviewLedger["decisions"][number];

export const METADATA_PREFIX = "<!-- eyeshine:decisions ";
export const METADATA_SUFFIX = " -->";

/**
 * `<!-- eyeshine:decisions <payload> -->` where payload is the base64url encoding (Buffer "base64url", no padding) of
 * `JSON.stringify({ version: 1, decisions })`.
 */
export function encodeMetadata(decisions: readonly PrDecision[]): string {
  const payload = Buffer.from(JSON.stringify({ version: 1, decisions })).toString("base64url");
  return `${METADATA_PREFIX}${payload}${METADATA_SUFFIX}`;
}

/**
 * Decisions stored in a comment body: the payload of the LAST `METADATA_PREFIX … METADATA_SUFFIX` occurrence, decoded
 * and validated with ReviewLedgerSchema. Returns [] when there is none, or when the payload is not valid base64url
 * JSON or fails validation.
 */
export function decodeMetadata(body: string): PrDecision[] {
  const start = body.lastIndexOf(METADATA_PREFIX);
  if (start === -1) return [];
  const end = body.indexOf(METADATA_SUFFIX, start + METADATA_PREFIX.length);
  if (end === -1) return [];
  const payload = body.slice(start + METADATA_PREFIX.length, end);
  if (!/^[A-Za-z0-9_-]*$/.test(payload)) return [];
  try {
    const json = Buffer.from(payload, "base64url").toString("utf8");
    return ReviewLedgerSchema.parse(JSON.parse(json)).decisions;
  } catch {
    return [];
  }
}

/**
 * Ledger semantics: a decision in `added` replaces any decision in `existing` for the same checkId and evidenceHash.
 * Result: the kept `existing` decisions in their order, then `added` in its order (when `added` itself repeats a
 * checkId + evidenceHash, the last one wins and takes the position of the first). Inputs are not modified.
 */
export function mergeDecisions(existing: readonly PrDecision[], added: readonly PrDecision[]): PrDecision[] {
  const keyOf = (decision: PrDecision): string => `${decision.checkId}\u0000${decision.evidenceHash}`;
  const addedMap = new Map<string, PrDecision>();
  for (const decision of added) {
    addedMap.set(keyOf(decision), { ...decision });
  }
  const kept = existing.filter((x) => !addedMap.has(keyOf(x))).map((x) => ({ ...x }));
  return [...kept, ...addedMap.values()];
}

/**
 * Comment body with every metadata comment removed (`METADATA_PREFIX` up to the next `METADATA_SUFFIX`, plus the line
 * break that follows it, if any), trimmed at the end, then `\n\n` + encodeMetadata(decisions) appended — or just
 * encodeMetadata(decisions) when the remaining text is empty.
 */
export function withMetadata(body: string, decisions: readonly PrDecision[]): string {
  let text = body;
  let start = text.indexOf(METADATA_PREFIX);
  while (start !== -1) {
    const suffix = text.indexOf(METADATA_SUFFIX, start + METADATA_PREFIX.length);
    if (suffix === -1) break;
    let end = suffix + METADATA_SUFFIX.length;
    if (text.startsWith("\r\n", end)) end += 2;
    else if (text.startsWith("\n", end)) end += 1;
    text = text.slice(0, start) + text.slice(end);
    start = text.indexOf(METADATA_PREFIX);
  }
  const rest = text.trimEnd();
  return rest === "" ? encodeMetadata(decisions) : `${rest}\n\n${encodeMetadata(decisions)}`;
}

/** The ledger form of the decisions (for core/review applyLedger). */
export function ledgerOf(decisions: readonly PrDecision[]): ReviewLedger {
  return { version: 1, decisions: decisions.map((x) => ({ ...x })) };
}
