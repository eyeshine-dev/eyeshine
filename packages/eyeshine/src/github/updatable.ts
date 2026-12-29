// Checks whose capture can be accepted as the new baseline from the pull request (`/eyeshine update`, or the
// "Approve and make it the new baseline" box). Like the reviewable block, it lives in the bot's sticky comment so the comment workflow never
// needs the run artifacts: the accepted capture is already in the repository (images branch) and the target path is
// computed by the e2e job, which knows the configuration.
import { z } from "zod";
import { baselineRelativePath } from "../core/baselines";
import { baseCheckId } from "../core/naming";
import type { RunManifest } from "../core/schema/manifest";
import { isSafeBaselinePath, type PullRequestBranch } from "./git";

export const UPDATABLE_STATUSES = ["failed", "ai-rejected", "ai-rescued", "new"] as const;

export interface UpdatableEntry {
  checkId: string;
  status: (typeof UPDATABLE_STATUSES)[number];
  /** Repository-relative path of the baseline to write (isSafeBaselinePath). */
  baselinePath: string;
  /** The captured image, already committed: commit sha (40 hex) and path in that commit. */
  actual: { commit: string; path: string };
}

export interface UpdatableBlock {
  /** Head commit of the pull request that the run tested. */
  sha: string;
  entries: UpdatableEntry[];
}

export const UPDATABLE_PREFIX = "<!-- eyeshine:updatable ";
export const UPDATABLE_SUFFIX = " -->";

/** Schema of an entry: `baselinePath` is refined with isSafeBaselinePath, because it is where the bot writes. */
export const UpdatableEntrySchema = z
  .object({
    checkId: z.string().min(1).max(500),
    status: z.enum(UPDATABLE_STATUSES),
    baselinePath: z.string().refine(isSafeBaselinePath),
    actual: z
      .object({
        commit: z.string().regex(/^[0-9a-f]{40}$/),
        path: z
          .string()
          .min(1)
          .max(1000)
          .regex(/^[A-Za-z0-9._@/-]+$/),
      })
      .strict(),
  })
  .strict();

/** Schema of the decoded payload (all objects strict): `{ version: 1, sha: 40 hex, entries: (max 1000) }`. */
export const UpdatablePayloadSchema = z
  .object({
    version: z.literal(1),
    sha: z.string().regex(/^[0-9a-f]{40}$/),
    entries: z.array(UpdatableEntrySchema).max(1000),
  })
  .strict();

/** True when `status` is one of UPDATABLE_STATUSES (narrows a manifest check status). */
function isUpdatableStatus(status: string): status is (typeof UPDATABLE_STATUSES)[number] {
  return (UPDATABLE_STATUSES as readonly string[]).includes(status);
}

/**
 * Entries for the checks of `manifest` whose status is in UPDATABLE_STATUSES and that have an entry in
 * `actualImages` (keyed by check id), in manifest order. baselinePath =
 * `baselineRelativePath(baselinesDir, check.fingerprint, baseCheckId(check))` where `baselinesDir` is the baselines directory
 * relative to the REPOSITORY root (e.g. "apps/demo/eyeshine/baselines"); checks whose path is not isSafeBaselinePath,
 * or for which baselineRelativePath throws, are skipped.
 */
export function updatableFrom(
  manifest: RunManifest,
  baselinesDir: string,
  actualImages: Readonly<Record<string, { commit: string; path: string }>>,
): UpdatableEntry[] {
  const entries: UpdatableEntry[] = [];
  for (const check of manifest.checks) {
    const status = check.status;
    if (!isUpdatableStatus(status)) continue;
    const actual = actualImages[check.id];
    if (actual === undefined) continue;
    let baselinePath: string;
    try {
      baselinePath = baselineRelativePath(baselinesDir, check.fingerprint, baseCheckId(check));
    } catch {
      continue;
    }
    if (!isSafeBaselinePath(baselinePath)) continue;
    entries.push({
      checkId: check.id,
      status,
      baselinePath,
      actual: { commit: actual.commit, path: actual.path },
    });
  }
  return entries;
}

/**
 * `<!-- eyeshine:updatable <payload> -->`, payload = base64url (Buffer "base64url") of
 * `JSON.stringify({ version: 1, sha, entries })` with each entry written with exactly the keys
 * checkId, status, baselinePath, actual { commit, path } (in that order).
 */
export function encodeUpdatable(block: UpdatableBlock): string {
  const payload = {
    version: 1,
    sha: block.sha,
    entries: block.entries.map((e) => ({
      checkId: e.checkId,
      status: e.status,
      baselinePath: e.baselinePath,
      actual: { commit: e.actual.commit, path: e.actual.path },
    })),
  };
  return `${UPDATABLE_PREFIX}${Buffer.from(JSON.stringify(payload)).toString("base64url")}${UPDATABLE_SUFFIX}`;
}

/**
 * The block in the LAST `UPDATABLE_PREFIX … UPDATABLE_SUFFIX` occurrence of a body; null when there is none, when the
 * payload has characters outside /^[A-Za-z0-9_-]*$/, is not JSON, or fails UpdatablePayloadSchema.
 */
export function decodeUpdatable(body: string): UpdatableBlock | null {
  const start = body.lastIndexOf(UPDATABLE_PREFIX);
  if (start === -1) return null;
  const end = body.indexOf(UPDATABLE_SUFFIX, start + UPDATABLE_PREFIX.length);
  if (end === -1) return null;
  const payload = body.slice(start + UPDATABLE_PREFIX.length, end);
  if (!/^[A-Za-z0-9_-]*$/.test(payload)) return null;
  try {
    const parsed = UpdatablePayloadSchema.parse(
      JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
    );
    return { sha: parsed.sha, entries: parsed.entries };
  } catch {
    return null;
  }
}

/**
 * Body with every updatable block removed (prefix up to the next suffix, plus a following "\r\n" or "\n"), trimmed at
 * the end, then "\n\n" + encodeUpdatable(block) appended (just the encoding when the remaining text is empty). Other
 * blocks are kept.
 */
export function withUpdatable(body: string, block: UpdatableBlock): string {
  let text = body;
  let start = text.indexOf(UPDATABLE_PREFIX);
  while (start !== -1) {
    const suffix = text.indexOf(UPDATABLE_SUFFIX, start + UPDATABLE_PREFIX.length);
    if (suffix === -1) break;
    let end = suffix + UPDATABLE_SUFFIX.length;
    if (text.startsWith("\r\n", end)) end += 2;
    else if (text.startsWith("\n", end)) end += 1;
    text = text.slice(0, start) + text.slice(end);
    start = text.indexOf(UPDATABLE_PREFIX);
  }
  const rest = text.trimEnd();
  return rest === "" ? encodeUpdatable(block) : `${rest}\n\n${encodeUpdatable(block)}`;
}

export type UpdatePlan =
  { ok: false; error: string } | { ok: true; entries: UpdatableEntry[]; message: string };

/**
 * Plans `/eyeshine update <ids>` (or ticked update boxes), checked in this order:
 * 1. `block` null → error "There are no updatable checks on this pull request."
 * 2. `branch.headRepo !== branch.baseRepo` → error
 *    "Baselines cannot be pushed to a branch of another repository (fork). Run `eyeshine ui --from <artifact>` or `eyeshine update` locally and push the result."
 * 3. `block.sha !== branch.headSha` → error
 *    "The pull request has new commits since these results; wait for the new run before updating baselines."
 * 4. ids not in block.entries → error "Not updatable: `<id>`, `<id>`" (every unknown id, in request order, deduplicated).
 * 5. `{ ok: true, entries }` — the entries of the requested ids in request order, deduplicated — and message:
 *    "eyeshine: accept <n> new baseline(s)\n\n" + one "- <checkId>" line per entry joined with "\n" +
 *    "\n\nRequested by @<by> in #<pullRequest>."
 */
export function planUpdate(input: {
  checkIds: readonly string[];
  block: UpdatableBlock | null;
  branch: PullRequestBranch;
  by: string;
  pullRequest: number;
}): UpdatePlan {
  const { checkIds, block, branch, by, pullRequest } = input;
  if (block === null) {
    return { ok: false, error: "There are no updatable checks on this pull request." };
  }
  if (branch.headRepo !== branch.baseRepo) {
    return {
      ok: false,
      error:
        "Baselines cannot be pushed to a branch of another repository (fork). Run `eyeshine ui --from <artifact>` or `eyeshine update` locally and push the result.",
    };
  }
  if (block.sha !== branch.headSha) {
    return {
      ok: false,
      error:
        "The pull request has new commits since these results; wait for the new run before updating baselines.",
    };
  }
  // Deduplicate the requested ids, preserving first occurrence.
  const seen = new Set<string>();
  const requested: string[] = [];
  for (const id of checkIds) {
    if (!seen.has(id)) {
      seen.add(id);
      requested.push(id);
    }
  }
  const entriesById = new Map(block.entries.map((entry) => [entry.checkId, entry]));
  const unknown = requested.filter((id) => !entriesById.has(id));
  if (unknown.length > 0) {
    return { ok: false, error: `Not updatable: ${unknown.map((id) => `\`${id}\``).join(", ")}` };
  }
  const entries: UpdatableEntry[] = [];
  for (const id of requested) {
    const entry = entriesById.get(id);
    if (entry !== undefined) entries.push(entry);
  }
  const message =
    `eyeshine: accept ${entries.length} new baseline(s)\n\n` +
    entries.map((e) => `- ${e.checkId}`).join("\n") +
    `\n\nRequested by @${by} in #${pullRequest}.`;
  return { ok: true, entries, message };
}
