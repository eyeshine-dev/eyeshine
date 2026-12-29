// Baseline storage on disk: `<baselinesDir>/<fingerprint>/<checkId>.png`.
// `baselinesDir` is resolved against `rootDir` unless it is absolute.

import { mkdir, readdir, rename, stat, writeFile } from "node:fs/promises";
import { join, posix, relative, resolve, sep } from "node:path";

export interface BaselineLocation {
  /** Absolute path of the PNG file. */
  path: string;
  /** Path relative to `rootDir`, always with "/" separators. */
  relativePath: string;
  /** Fingerprint directory the baseline belongs to. */
  fingerprint: string;
  /** `exact` = current fingerprint, `fallback` = another fingerprint (opt-in). */
  source: "exact" | "fallback";
}

export interface BaselineEntry {
  fingerprint: string;
  checkId: string;
  /** Path relative to `rootDir`, always with "/" separators. */
  relativePath: string;
}

/** Throws a TypeError unless `value` is a single safe path segment (a fingerprint or check id). */
function assertPathComponent(value: string, label: string): void {
  if (value === "" || value === "." || value === ".." || value.includes("/") || value.includes("\\")) {
    throw new TypeError(
      `${label} must be a non-empty path segment without "/" or "\\": ${JSON.stringify(value)}`,
    );
  }
}

/** Converts Windows-style separators to "/", leaving everything else untouched. */
function toSlashes(baselinesDir: string): string {
  return baselinesDir.replaceAll("\\", "/");
}

/** "/"-separated form of `baselinesDir` for display paths: normalised, no leading "./", no trailing "/". */
function normaliseDir(baselinesDir: string): string {
  let dir = posix.normalize(toSlashes(baselinesDir));
  if (dir.startsWith("./")) {
    dir = dir.slice(2);
  }
  if (dir.endsWith("/")) {
    dir = dir.slice(0, -1);
  }
  return dir;
}

/** `absolutePath` expressed relative to `rootDir`, always with "/" separators. */
function toRelative(rootDir: string, absolutePath: string): string {
  return relative(rootDir, absolutePath).split(sep).join("/");
}

/** True when `error` is a Node.js ENOENT ("no such file or directory") failure. */
function isNotFoundError(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/** True when `filePath` exists and is a regular file. */
async function isFile(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile();
  } catch {
    return false;
  }
}

/** Names of the directories directly inside `dirAbs`, or null when that directory does not exist. */
async function listSubdirectories(dirAbs: string): Promise<string[] | null> {
  try {
    const entries = await readdir(dirAbs, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch (error) {
    if (isNotFoundError(error)) {
      return null;
    }
    throw error;
  }
}

/**
 * Relative ("/"-separated) path of the baseline of `checkId` for `fingerprint`:
 * `${baselinesDir}/${fingerprint}/${checkId}.png`, normalised: "\\" becomes "/", no "./" prefix, no duplicate or
 * trailing slashes (e.g. "./shots/" → "shots", "shots\\win" → "shots/win").
 * @throws {TypeError} when fingerprint or checkId is empty, contains "/" or "\\", or is "." or "..".
 */
export function baselineRelativePath(baselinesDir: string, fingerprint: string, checkId: string): string {
  assertPathComponent(fingerprint, "fingerprint");
  assertPathComponent(checkId, "checkId");
  const dir = normaliseDir(baselinesDir);
  return `${dir}/${fingerprint}/${checkId}.png`;
}

/**
 * Finds the baseline of a check.
 * 1. The exact path for `fingerprint` → source "exact".
 * 2. Only when `fallback === "any-fingerprint"`: the first existing `<baselinesDir>/<other>/<checkId>.png`,
 *    visiting the other fingerprint directories in ascending alphabetical order → source "fallback".
 * Returns null when nothing is found (including when the baselines directory does not exist).
 * @throws {TypeError} for invalid fingerprint/checkId (same rules as baselineRelativePath).
 */
export async function findBaseline(
  rootDir: string,
  baselinesDir: string,
  fingerprint: string,
  checkId: string,
  fallback: "off" | "any-fingerprint",
): Promise<BaselineLocation | null> {
  assertPathComponent(fingerprint, "fingerprint");
  assertPathComponent(checkId, "checkId");
  const dirAbs = resolve(rootDir, toSlashes(baselinesDir));
  const absolutePath = join(dirAbs, fingerprint, `${checkId}.png`);
  if (await isFile(absolutePath)) {
    return {
      path: absolutePath,
      relativePath: toRelative(rootDir, absolutePath),
      fingerprint,
      source: "exact",
    };
  }
  if (fallback !== "any-fingerprint") {
    return null;
  }
  const subdirectories = await listSubdirectories(dirAbs);
  if (subdirectories === null) {
    return null;
  }
  const others = subdirectories.filter((name) => name !== fingerprint).sort();
  for (const name of others) {
    const candidate = join(dirAbs, name, `${checkId}.png`);
    if (await isFile(candidate)) {
      return {
        path: candidate,
        relativePath: toRelative(rootDir, candidate),
        fingerprint: name,
        source: "fallback",
      };
    }
  }
  return null;
}

/**
 * Writes PNG bytes as the baseline of a check, creating directories as needed. The write is atomic:
 * bytes go to a temporary file in the same directory which is then renamed over the target.
 * Returns the location with source "exact".
 */
export async function writeBaseline(
  rootDir: string,
  baselinesDir: string,
  fingerprint: string,
  checkId: string,
  png: Uint8Array,
): Promise<BaselineLocation> {
  assertPathComponent(fingerprint, "fingerprint");
  assertPathComponent(checkId, "checkId");
  const dirAbs = resolve(rootDir, toSlashes(baselinesDir));
  const fingerprintDir = join(dirAbs, fingerprint);
  const target = join(fingerprintDir, `${checkId}.png`);
  await mkdir(fingerprintDir, { recursive: true });
  const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, png);
  await rename(temporary, target);
  return {
    path: target,
    relativePath: toRelative(rootDir, target),
    fingerprint,
    source: "exact",
  };
}

/**
 * Lists every `<fingerprint>/<checkId>.png` under the baselines directory (one level of fingerprint directories,
 * only `.png` files), sorted by fingerprint then checkId. Returns [] when the directory does not exist.
 */
export async function listBaselines(rootDir: string, baselinesDir: string): Promise<BaselineEntry[]> {
  const dirAbs = resolve(rootDir, toSlashes(baselinesDir));
  const subdirectories = await listSubdirectories(dirAbs);
  if (subdirectories === null) {
    return [];
  }
  const entries: BaselineEntry[] = [];
  for (const fingerprint of subdirectories.sort()) {
    const fingerprintDir = join(dirAbs, fingerprint);
    const files = await readdir(fingerprintDir, { withFileTypes: true });
    const checkIds = files
      .filter((file) => file.isFile() && file.name.endsWith(".png"))
      .map((file) => file.name.slice(0, -".png".length))
      .sort();
    for (const checkId of checkIds) {
      entries.push({
        fingerprint,
        checkId,
        relativePath: toRelative(rootDir, join(fingerprintDir, `${checkId}.png`)),
      });
    }
  }
  return entries;
}
