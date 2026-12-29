// Review checkboxes in the sticky comment. Ticking one edits the comment, which GitHub reports as an
// `issue_comment` "edited" event; the review job compares the body before and after the edit.

export type BoxAction = "approve" | "reject";

export interface Box {
  action: BoxAction;
  checkId: string;
}

export interface BoxChanges {
  /** Check ids newly ticked as Approve (and not also newly ticked as Reject), in body order. */
  approve: string[];
  /** Check ids newly ticked as Reject (and not also newly ticked as Approve), in body order. */
  reject: string[];
  /** Check ids newly ticked both ways in the same edit, in body order. */
  conflicts: string[];
}

/** A parsed box line; `cleared` is the same line with the tick character replaced by a space. */
interface BoxMatch {
  action: BoxAction;
  checkId: string;
  ticked: boolean;
  cleared: string;
}

const BOX = /^(\s*[-*] \[)([ xX])(\] .*<!-- eyeshine:(approve|reject):([A-Za-z0-9._-]{1,200}) -->\s*)$/;

/**
 * Parses one raw line into a {@link BoxMatch}, or null when the line is not a box line. A trailing "\r" is
 * stripped before matching and restored on the rebuilt line, so CRLF bodies keep their line endings.
 */
function matchBox(raw: string): BoxMatch | null {
  const cr = raw.endsWith("\r");
  const line = cr ? raw.slice(0, -1) : raw;
  const match = BOX.exec(line);
  if (match === null) {
    return null;
  }
  const head = match[1];
  const tail = match[3];
  const action = match[4];
  const checkId = match[5];
  if (action !== "approve" && action !== "reject") {
    return null;
  }
  // The regex guarantees groups 1, 3 and 5; the checks satisfy noUncheckedIndexedAccess.
  if (checkId === undefined || head === undefined || tail === undefined) {
    return null;
  }
  return {
    action,
    checkId,
    ticked: match[2] === "x" || match[2] === "X",
    cleared: `${head} ${tail}${cr ? "\r" : ""}`,
  };
}

/**
 * A box line: optional leading spaces, "-" or "*", one space, "[ ]" / "[x]" / "[X]", one space, any label, then
 * `<!-- eyeshine:<approve|reject>:<checkId> -->` (checkId matching /^[A-Za-z0-9._-]{1,200}$/) and optional trailing
 * spaces; line breaks "\n" or "\r\n". Returns the ticked boxes ("[x]" or "[X]") in body order, without duplicates.
 */
export function tickedBoxes(body: string): Box[] {
  const boxes: Box[] = [];
  const seen = new Set<string>();
  for (const raw of body.split("\n")) {
    const box = matchBox(raw);
    if (box === null || !box.ticked) {
      continue;
    }
    const key = `${box.action}:${box.checkId}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    boxes.push({ action: box.action, checkId: box.checkId });
  }
  return boxes;
}

/**
 * Boxes ticked in `after` that were not ticked in `before` (same action and checkId), split into approve, reject
 * and conflicts. Order: the order of `after`.
 */
export function newlyTicked(before: string, after: string): BoxChanges {
  const old = new Set(tickedBoxes(before).map((box) => `${box.action}:${box.checkId}`));
  const fresh = tickedBoxes(after).filter((box) => !old.has(`${box.action}:${box.checkId}`));
  const approveIds = new Set(fresh.filter((box) => box.action === "approve").map((box) => box.checkId));
  const rejectIds = new Set(fresh.filter((box) => box.action === "reject").map((box) => box.checkId));
  const changes: BoxChanges = { approve: [], reject: [], conflicts: [] };
  for (const box of fresh) {
    if (approveIds.has(box.checkId) && rejectIds.has(box.checkId)) {
      if (!changes.conflicts.includes(box.checkId)) {
        changes.conflicts.push(box.checkId);
      }
    } else if (box.action === "approve") {
      changes.approve.push(box.checkId);
    } else {
      changes.reject.push(box.checkId);
    }
  }
  return changes;
}

/**
 * Body with box lines unticked ("[x]"/"[X]" → "[ ]"): every box line when `checkIds` is undefined, else only the
 * lines of those check ids. Other lines, including line endings, are unchanged.
 */
export function untickBoxes(body: string, checkIds?: readonly string[]): string {
  return body
    .split("\n")
    .map((raw) => {
      const box = matchBox(raw);
      if (box === null || !box.ticked) {
        return raw;
      }
      if (checkIds !== undefined && !checkIds.includes(box.checkId)) {
        return raw;
      }
      return box.cleared;
    })
    .join("\n");
}

/**
 * Replaces the review-state line of a check — a line starting with "**Review:** " and ending with
 * `<!-- eyeshine:state:<checkId> -->` (optional trailing spaces) — with `**Review:** <text> <!-- eyeshine:state:<checkId> -->`.
 * Returns the body unchanged when there is no such line. `text` is inserted literally ("$" patterns included).
 */
export function setReviewState(body: string, checkId: string, text: string): string {
  const marker = `<!-- eyeshine:state:${checkId} -->`;
  return body
    .split("\n")
    .map((raw) => {
      const cr = raw.endsWith("\r");
      const line = cr ? raw.slice(0, -1) : raw;
      if (!line.startsWith("**Review:** ") || !line.trimEnd().endsWith(marker)) {
        return raw;
      }
      // Built by concatenation (never String.replace), so "$&"-style patterns in text stay literal.
      return `**Review:** ${text} ${marker}${cr ? "\r" : ""}`;
    })
    .join("\n");
}

/**
 * Boxes ticked in `before` that are no longer ticked in `after` (same action and checkId), in the order of `before`,
 * without duplicates.
 */
export function newlyUnticked(before: string, after: string): Box[] {
  const now = new Set(tickedBoxes(after).map((box) => `${box.action}:${box.checkId}`));
  return tickedBoxes(before).filter((box) => !now.has(`${box.action}:${box.checkId}`));
}

/**
 * Sets the two boxes of a check to mirror its decision: the approve box line of `checkId` is ticked ("[x]") exactly
 * when `state` is "approve", the reject box line exactly when `state` is "reject"; with null both are unticked ("[ ]").
 * Only box lines of that check id change (other checks, other lines and line endings are kept).
 */
export function setBoxes(body: string, checkId: string, state: BoxAction | null): string {
  return body
    .split("\n")
    .map((raw) => {
      const box = matchBox(raw);
      if (box === null || box.checkId !== checkId) {
        return raw;
      }
      const wanted = state !== null && box.action === state;
      if (box.ticked === wanted) {
        return raw;
      }
      if (!wanted) {
        return box.cleared;
      }
      // Tick the cleared line: `cleared` is `${head} ${tail}` with the CR kept, and head always ends with the
      // checkbox's "[", so the first "[" is the one to put an "x" after (CR and trailing spaces stay put).
      const open = box.cleared.indexOf("[");
      return `${box.cleared.slice(0, open + 1)}x${box.cleared.slice(open + 2)}`;
    })
    .join("\n");
}

/** Matches an update box line: bullet + indent, mark, label with the update marker, check id, rest, optional CR. */
const UPDATE_BOX = /^(\s*[-*] )\[([ xX])\]( .*?<!-- eyeshine:update:(.+?) -->)(.*?)(\r?)$/;

/**
 * Check ids whose "Approve and make it the new baseline" box is ticked: lines matching
 * /^\s*[-*] \[([ xX])\] .*?<!-- eyeshine:update:(.+?) -->/ (CRLF tolerated), ticked when the mark is "x" or "X";
 * in order of appearance, without duplicates.
 */
export function tickedUpdates(body: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const raw of body.split("\n")) {
    const match = UPDATE_BOX.exec(raw);
    if (match === null) {
      continue;
    }
    const mark = match[2];
    const checkId = match[4];
    // The regex guarantees groups 2 and 4; the checks satisfy noUncheckedIndexedAccess.
    if (mark === undefined || checkId === undefined) {
      continue;
    }
    if (mark !== "x" && mark !== "X") {
      continue;
    }
    if (seen.has(checkId)) {
      continue;
    }
    seen.add(checkId);
    ids.push(checkId);
  }
  return ids;
}

/** Check ids whose update box is ticked in `after` but not in `before`, in the order of `after`. */
export function newlyTickedUpdates(before: string, after: string): string[] {
  const was = new Set(tickedUpdates(before));
  return tickedUpdates(after).filter((id) => !was.has(id));
}

/**
 * Rewrites the update box line(s) of `checkId`: with a note → `<indent>- [x] <label> <!-- eyeshine:update:<id> --> — <note>`;
 * with null → `<indent>- [ ] <label> <!-- eyeshine:update:<id> -->`. Any text after the marker is replaced; the
 * bullet character, indentation, label and a trailing "\r" are kept. Other lines are unchanged.
 */
export function markUpdated(body: string, checkId: string, note: string | null): string {
  return body
    .split("\n")
    .map((raw) => {
      const match = UPDATE_BOX.exec(raw);
      if (match === null) {
        return raw;
      }
      const head = match[1];
      const label = match[3];
      const id = match[4];
      const cr = match[6];
      // The regex guarantees groups 1, 3 and 6; the checks satisfy noUncheckedIndexedAccess.
      if (head === undefined || label === undefined || id === undefined || cr === undefined) {
        return raw;
      }
      if (id !== checkId) {
        return raw;
      }
      return note !== null ? `${head}[x]${label} — ${note}${cr}` : `${head}[ ]${label}${cr}`;
    })
    .join("\n");
}
