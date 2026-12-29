// The baselines accepted from the pull request, carried from comment to comment so that they can be taken back: once the
// tests pass with a new baseline, its check is not in the results any more.
import { z } from "zod";
import { type UpdatableEntry, UpdatableEntrySchema } from "./updatable";

export interface AcceptedBaseline extends UpdatableEntry {
  /** Blob of the accepted capture. */
  blob: string;
  /** Blob of the baseline that it replaced; null when there was none. */
  previous: string | null;
  /** Commit that accepted it. */
  commit: string;
  /** Login of the person who accepted it. */
  by: string;
}

const PREFIX = "<!-- eyeshine:accepted-baselines ";
const SUFFIX = " -->";
const LIST_START = "<!-- eyeshine:accepted-list -->";
const LIST_END = "<!-- /eyeshine:accepted-list -->";

/** A comment holds 65,536 characters: beyond this, the oldest can only be taken back with Git. */
const MAX_ACCEPTED = 50;

const Sha = z.string().regex(/^[0-9a-f]{40}$|^[0-9a-f]{64}$/);
const PayloadSchema = z
  .object({
    version: z.literal(1),
    entries: z
      .array(
        UpdatableEntrySchema.extend({
          blob: Sha,
          previous: Sha.nullable(),
          commit: Sha,
          by: z.string().min(1).max(100),
        }).strict(),
      )
      .max(MAX_ACCEPTED),
  })
  .strict();

/** The accepted baselines of a comment, oldest first; [] when there are none or the block is not valid. */
export function decodeAccepted(body: string): AcceptedBaseline[] {
  const start = body.lastIndexOf(PREFIX);
  const end = body.indexOf(SUFFIX, start + PREFIX.length);
  if (start === -1 || end === -1) return [];
  const payload = body.slice(start + PREFIX.length, end);
  if (!/^[A-Za-z0-9_-]*$/.test(payload)) return [];
  try {
    return PayloadSchema.parse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))).entries;
  } catch {
    return [];
  }
}

/** The comment with its block replaced; without a block when there are no entries. */
export function withAccepted(body: string, entries: readonly AcceptedBaseline[]): string {
  const rest = body.replace(/<!-- eyeshine:accepted-baselines [^>]*-->(?:\r?\n)?/g, "").trimEnd();
  if (entries.length === 0) return rest;
  const payload = JSON.stringify({ version: 1, entries: entries.slice(-MAX_ACCEPTED) });
  return `${rest}\n\n${PREFIX}${Buffer.from(payload).toString("base64url")}${SUFFIX}`;
}

/** The last baseline accepted for a check: the one that can be taken back. */
export function lastAccepted(
  entries: readonly AcceptedBaseline[],
  checkId: string,
): AcceptedBaseline | undefined {
  return entries.findLast((entry) => entry.checkId === checkId);
}

/** The list of accepted baselines for a new comment, with a ticked box each; "" when there are none. */
export function acceptedList(entries: readonly AcceptedBaseline[]): string {
  const ids = [...new Set(entries.map((entry) => entry.checkId))];
  if (ids.length === 0) return "";
  const lines = ids.map((id) => {
    const entry = lastAccepted(entries, id);
    return `- [x] \`${id}\`, by \`${entry?.by}\` in ${entry?.commit.slice(0, 7)} <!-- eyeshine:accepted:${id} -->`;
  });
  const title =
    "**New baselines accepted in this pull request.** Untick one to go back to the previous baseline:";
  return [LIST_START, "", title, "", ...lines, LIST_END].join("\n");
}

const LISTED = /^\s*[-*] \[[xX]\] .*<!-- eyeshine:accepted:([A-Za-z0-9._-]{1,200}) -->\s*$/gm;

/** Checks whose box in the list was ticked in `before` and is not in `after`. */
export function newlyUntickedAccepted(before: string, after: string): string[] {
  const listed = (body: string) => [...body.matchAll(LISTED)].map((match) => match[1] ?? "");
  const now = new Set(listed(after));
  return [...new Set(listed(before))].filter((id) => !now.has(id));
}

/** The comment without the line of a check in the list, and without the list when it was the only one. */
export function unlist(body: string, checkId: string): string {
  const next = body
    .split("\n")
    .filter((line) => !line.includes(`<!-- eyeshine:accepted:${checkId} -->`))
    .join("\n");
  return next.includes("<!-- eyeshine:accepted:") ? next : withoutList(next);
}

/** The comment without the list (an earlier comment: the next one has it). */
export function withoutList(body: string): string {
  const start = body.indexOf(LIST_START);
  const end = body.indexOf(LIST_END, start);
  return start === -1 || end === -1
    ? body
    : body.slice(0, start) + body.slice(end + LIST_END.length).trimStart();
}
