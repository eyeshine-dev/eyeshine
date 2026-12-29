// Region sidecar files read and written by the review UI's region editor.
//
// The editor writes into the repository (config.regionsDir), so every request is checked here: the check id must be
// a safe single file-name segment (run manifests may come from CI artifacts, see `eyeshine ui --from`), the file must
// resolve inside the regions directory, and the body must pass the same schema the runners use.
import { rm, stat } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { z } from "zod";
import { sanitizeFileSegment } from "../core/naming";
import { loadRegionsFile, saveRegionsFile } from "../core/regions";
import { RegionRuleSchema } from "../core/schema/regions";
import { resolveInside } from "./sandbox";
import type { RegionsResponse } from "./types";

/** Most rules a regions file may hold (a page with more needs a different approach, not a longer file). */
export const MAX_REGIONS = 200;

const CHECK_ID_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/;

const RegionsRequestSchema = z.object({ regions: z.array(RegionRuleSchema).max(MAX_REGIONS) }).strict();

/** A request the region editor cannot serve; `status` is the HTTP status to answer with. */
export class RegionsError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * True when `checkId` can name a regions file: letters, digits, ".", "_" and "-", 1–200 characters, not starting
 * with ".", no "..", and unchanged by sanitizeFileSegment (no Windows reserved names such as "con").
 */
export function isSafeCheckId(checkId: string): boolean {
  return CHECK_ID_RE.test(checkId) && !checkId.includes("..") && sanitizeFileSegment(checkId) === checkId;
}

/** Absolute and repo-relative (\"/\" separators) paths of the regions file of a check. */
function regionsFile(rootDir: string, regionsDir: string, checkId: string): { file: string; path: string } {
  if (!isSafeCheckId(checkId)) throw new RegionsError(400, "This check id cannot name a regions file");
  const file = resolveInside(resolve(rootDir, regionsDir), `${checkId}.json`);
  if (file === null) throw new RegionsError(400, "This check id cannot name a regions file");
  return { file, path: relative(rootDir, file).split(sep).join("/") };
}

async function exists(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

/** Reads the regions file of a check (an empty list when it does not exist). */
export async function readRegions(
  rootDir: string,
  regionsDir: string,
  checkId: string,
): Promise<RegionsResponse> {
  const { file, path } = regionsFile(rootDir, regionsDir, checkId);
  try {
    const regions = await loadRegionsFile(rootDir, regionsDir, checkId);
    return { path, exists: await exists(file), regions };
  } catch (error) {
    const reason =
      error instanceof z.ZodError
        ? (error.issues[0]?.message ?? "invalid")
        : error instanceof Error
          ? error.message.replaceAll(file, path)
          : String(error);
    throw new RegionsError(422, `${path} cannot be edited: ${reason}. Fix or delete the file, then reload.`);
  }
}

/**
 * Validates `body` (`{ regions: [...] }`, the runners' region schema, at most MAX_REGIONS) and writes the regions
 * file atomically; an empty list deletes the file.
 */
export async function writeRegions(
  rootDir: string,
  regionsDir: string,
  checkId: string,
  body: unknown,
): Promise<RegionsResponse> {
  const { file, path } = regionsFile(rootDir, regionsDir, checkId);
  const parsed = RegionsRequestSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue && issue.path.length > 0 ? ` (${issue.path.join(".")})` : "";
    throw new RegionsError(400, `Invalid regions${where}: ${issue?.message ?? "invalid"}`);
  }
  const { regions } = parsed.data;
  if (regions.length === 0) {
    await rm(file, { force: true });
    return { path, exists: false, regions: [] };
  }
  await saveRegionsFile(rootDir, regionsDir, checkId, regions);
  return { path, exists: true, regions };
}
