// Path sandbox of the review UI server: every file it serves or writes must resolve inside an allowed directory.
import { isAbsolute, relative, resolve, sep } from "node:path";

const WINDOWS_DRIVE_RE = /^[A-Za-z]:/;

const RUN_ID_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$/;

const CONTENT_TYPES: Record<string, string> = {
  png: "image/png",
  json: "application/json",
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  svg: "image/svg+xml",
  map: "application/json",
};

/**
 * Resolves `relPath` (a URL path segment sequence, "/" separators) inside `root` and returns the absolute path, or null
 * when it is not a safe relative path inside `root`.
 *
 * Rejected (null): empty string; any NUL character; any backslash; absolute paths (leading "/" or a Windows drive such
 * as "C:"); any segment that is "." or ".." (even when the result would stay inside); empty segments ("a//b", trailing
 * "/"); segments starting with "." (hidden files such as ".git"); a result equal to `root` itself.
 * Percent-decoding is NOT performed here (the caller decodes once); "%2e%2e" is therefore just a literal name.
 */
export function resolveInside(root: string, relPath: string): string | null {
  if (
    relPath === "" ||
    relPath.includes("\u0000") ||
    relPath.includes("\\") ||
    relPath.startsWith("/") ||
    WINDOWS_DRIVE_RE.test(relPath)
  ) {
    return null;
  }
  const segments = relPath.split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === ".." || segment.startsWith(".")) {
      return null;
    }
  }
  const target = resolve(root, ...segments);
  const rel = relative(resolve(root), target);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    return null;
  }
  return target;
}

/**
 * Content type of a served file by extension (case-insensitive): .png → "image/png", .json → "application/json",
 * .html → "text/html; charset=utf-8", .js and .mjs → "text/javascript; charset=utf-8", .css → "text/css; charset=utf-8",
 * .svg → "image/svg+xml", .map → "application/json"; anything else → null (not servable).
 */
export function contentTypeOf(file: string): string | null {
  const lastSegment = file.slice(file.lastIndexOf("/") + 1);
  const dot = lastSegment.lastIndexOf(".");
  if (dot <= 0) {
    return null;
  }
  const extension = lastSegment.slice(dot + 1).toLowerCase();
  return CONTENT_TYPES[extension] ?? null;
}

/**
 * Run ids are directory names written by eyeshine (`20261214-130831-729c`): letters, digits, ".", "_" and "-", at most
 * 100 characters, not starting with "." — true when `id` is one.
 */
export function isRunId(id: string): boolean {
  return RUN_ID_RE.test(id);
}
