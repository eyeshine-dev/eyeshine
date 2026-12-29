// Review commands in pull-request comments: `/eyeshine approve|reject|update|undo [<checkId>...] [-- <reason>]`.

export type ReviewCommandAction = "approve" | "reject" | "update" | "undo";

export interface ReviewCommand {
  action: ReviewCommandAction;
  /** Explicit check ids, or every pending review of the run. */
  checkIds: string[] | "all-pending";
  reason?: string;
}

export type ParsedCommand = { ok: true; command: ReviewCommand } | { ok: false; error: string };

/**
 * Parses the review command of a comment, or returns null when the comment has none.
 *
 * Lines are scanned in order, each trimmed. Lines inside fenced code blocks (between lines starting with "```") and
 * quoted lines (starting with ">") are ignored. The command line is the first remaining line equal to "/eyeshine" or
 * starting with "/eyeshine" followed by a space or tab ("/eyeshines" is not a command). Its tokens are the rest of
 * the line split on runs of whitespace.
 *
 * - no token → `{ ok: false, error: "Missing command. Use approve, reject, update or undo." }`
 * - first token not approve/reject/update/undo → `{ ok: false, error: 'Unknown command "<token>". Use approve, reject, update or undo.' }`
 * - a token "--" ends the ids; the reason is the remaining tokens joined with one space (omitted when empty)
 * - ids must match /^[A-Za-z0-9._-]{1,200}$/, else `{ ok: false, error: 'Invalid check id "<id>"' }`; duplicates are
 *   removed (first occurrence kept); more than 100 distinct ids → `{ ok: false, error: "Too many check ids (max 100)" }`
 * - no ids: approve and reject → "all-pending"; update and undo → `{ ok: false, error: "<action> needs at least one check id" }`
 */
export function parseReviewCommand(body: string): ParsedCommand | null {
  let inFence = false;
  let commandLine: string | undefined;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence || line.startsWith(">")) {
      continue;
    }
    if (line === "/eyeshine" || /^\/eyeshine[ \t]/.test(line)) {
      commandLine = line;
      break;
    }
  }
  if (commandLine === undefined) {
    return null;
  }

  const tokens = commandLine.slice("/eyeshine".length).trim().split(/\s+/).filter(Boolean);
  const [actionToken, ...rest] = tokens;
  if (actionToken === undefined) {
    return { ok: false, error: "Missing command. Use approve, reject, update or undo." };
  }

  const isAction = (token: string): token is ReviewCommandAction =>
    token === "approve" || token === "reject" || token === "update" || token === "undo";
  if (!isAction(actionToken)) {
    return {
      ok: false,
      error: `Unknown command "${actionToken}". Use approve, reject, update or undo.`,
    };
  }
  const action = actionToken;

  const separator = rest.indexOf("--");
  const idTokens = separator === -1 ? rest : rest.slice(0, separator);
  const reason = separator === -1 ? "" : rest.slice(separator + 1).join(" ");

  const idPattern = /^[A-Za-z0-9._-]{1,200}$/;
  const uniqueIds = new Set<string>();
  for (const id of idTokens) {
    if (!idPattern.test(id)) {
      return { ok: false, error: `Invalid check id "${id}"` };
    }
    uniqueIds.add(id);
  }
  if (uniqueIds.size > 100) {
    return { ok: false, error: "Too many check ids (max 100)" };
  }

  if (uniqueIds.size === 0) {
    if (action === "update" || action === "undo") {
      return { ok: false, error: `${action} needs at least one check id` };
    }
    return {
      ok: true,
      command: { action, checkIds: "all-pending", ...(reason ? { reason } : {}) },
    };
  }
  return {
    ok: true,
    command: { action, checkIds: [...uniqueIds], ...(reason ? { reason } : {}) },
  };
}
