// Stable identifiers and safe file names.

import { sha256Hex } from "./hash";

export interface FingerprintParts {
  /** Browser engine name, e.g. "chromium", "firefox", "webkit", "electron". */
  browser: string;
  viewport: { width: number; height: number };
  /** Device pixel ratio, e.g. 1, 2, 1.5. */
  dpr: number;
  /** Node.js `process.platform` value ("linux", "darwin", "win32"…) or an already friendly name. */
  platform: string;
}

/** Latin letters that Unicode does not split into a base letter and a mark. */
const LATIN: Readonly<Record<string, string>> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  ł: "l",
  đ: "d",
  ð: "d",
  þ: "th",
  ı: "i",
};

const shortHash = (text: string): string => sha256Hex(text).slice(0, 8);

/**
 * Converts free text into a lowercase ASCII slug.
 * - Unicode is normalised with NFKD and diacritics are removed ("Añadir café" → "anadir-cafe", "Straße" → "strasse").
 * - Every run of characters outside [a-z0-9] becomes a single "-"; leading/trailing "-" are removed.
 * - When that loses something that tells texts apart, "-" and 8 hex characters of the SHA-256 of the text are added:
 *   letters or digits of other alphabets ("Menú 予約" → "menu-3f0c…"), what does not fit in `maxLength` (default 80,
 *   the hash included), or everything ("€" → only the hash). Two titles in Japanese must not share a baseline.
 * - An empty input becomes "unnamed".
 */
export function slugify(input: string, maxLength = 80): string {
  if (input === "") return "unnamed";
  const text = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[ßæœøłđðþı]/g, (letter) => LATIN[letter] ?? letter);
  const slug = text.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const otherAlphabet = /(?![a-z0-9])[\p{L}\p{N}]/u.test(text);
  if (!otherAlphabet && slug !== "" && slug.length <= maxLength) return slug;
  const start = slug.slice(0, maxLength - 9).replace(/-+$/, "");
  return `${start}${start === "" ? "" : "-"}${shortHash(input.normalize("NFKC"))}`;
}

/** Longest check id: it names files, and the regions editor takes names of up to 120 characters. */
const MAX_ID_LENGTH = 120;

/**
 * Builds the stable id of a visual check.
 * - Segments: every entry of `titlePath` followed by `name` (when given), empty strings skipped,
 *   each segment slugified, joined with "--".
 * - `index` (0-based position among the checks of the test with the same name, or without one; default 0): when > 0,
 *   "_{index + 1}" is appended. No slug has a "_", so the second unnamed check of a test and one named "2" differ.
 * - Ids longer than MAX_ID_LENGTH are cut before the counter and get "-" + the first 8 hex chars of the SHA-256 of the
 *   uncut id.
 * Examples: (["Checkout", "pays with card"], "summary") → "checkout--pays-with-card--summary";
 *           (["Home"], undefined, 2) → "home_3".
 */
export function buildCheckId(titlePath: readonly string[], name?: string, index = 0): string {
  const segments = name === undefined ? [...titlePath] : [...titlePath, name];
  const joined = segments
    .filter((segment) => segment !== "")
    .map((segment) => slugify(segment))
    .join("--");
  const counter = index > 0 ? `_${index + 1}` : "";
  const room = MAX_ID_LENGTH - counter.length;
  if (joined.length <= room) return `${joined}${counter}`;
  return `${joined.slice(0, room - 9).replace(/-+$/, "")}-${shortHash(joined)}${counter}`;
}

/**
 * What tells apart the results of one check in the same run: the project of the runner (a browser, a device) and the
 * repetition (`--repeat-each`). undefined when there is nothing to tell apart.
 */
export function variantOf(project: string, repeat = 0): string | undefined {
  const parts = [...(project ? [slugify(project, 28)] : []), ...(repeat > 0 ? [`repeat-${repeat + 1}`] : [])];
  return parts.length > 0 ? parts.join("-") : undefined;
}

/** Id of a check without its variant: the one of its baseline and its regions file, which every variant shares. */
export function baseCheckId({ id, variant }: { id: string; variant?: string | undefined }): string {
  return variant !== undefined && id.endsWith(`.${variant}`) ? id.slice(0, -variant.length - 1) : id;
}

const PLATFORM_ALIASES: Record<string, string> = {
  darwin: "macos",
  win32: "windows",
  linux: "linux",
};

function formatDpr(dpr: number): string {
  return Number.isInteger(dpr) ? String(dpr) : Number(dpr.toFixed(2)).toString();
}

function formatPlatform(platform: string): string {
  return PLATFORM_ALIASES[platform] ?? slugify(platform);
}

/**
 * Builds the environment fingerprint used to separate baselines:
 * `{browser}-{width}x{height}@{dpr}x-{platform}`, e.g. "chromium-1280x720@2x-linux".
 * - browser: slugified.
 * - dpr: integers without decimals ("2"), otherwise up to 2 decimals without trailing zeros ("1.5", "1.25").
 * - platform: "darwin" → "macos", "win32" → "windows", "linux" → "linux"; any other value slugified.
 * - Parts can be left out with `include` (all true by default); remaining parts keep their order
 *   and are joined with "-". Viewport and dpr stay glued as "1280x720@2x" when both are included;
 *   viewport alone renders "1280x720"; dpr alone renders "2x".
 *   Examples: include { platform: false } → "chromium-1280x720@2x";
 *             include { viewport: false } → "chromium-2x-linux".
 * - When every part is excluded the fingerprint is "default".
 */
export function buildFingerprint(
  parts: FingerprintParts,
  include: { browser?: boolean; viewport?: boolean; dpr?: boolean; platform?: boolean } = {},
): string {
  const wantBrowser = include.browser ?? true;
  const wantViewport = include.viewport ?? true;
  const wantDpr = include.dpr ?? true;
  const wantPlatform = include.platform ?? true;

  const dprText = formatDpr(parts.dpr);
  const chunks: string[] = [];
  if (wantBrowser) {
    chunks.push(slugify(parts.browser));
  }
  if (wantViewport && wantDpr) {
    chunks.push(`${parts.viewport.width}x${parts.viewport.height}@${dprText}x`);
  } else if (wantViewport) {
    chunks.push(`${parts.viewport.width}x${parts.viewport.height}`);
  } else if (wantDpr) {
    chunks.push(`${dprText}x`);
  }
  if (wantPlatform) {
    chunks.push(formatPlatform(parts.platform));
  }
  return chunks.length === 0 ? "default" : chunks.join("-");
}

const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * Makes a string safe as a single file-name segment on Linux, macOS and Windows.
 * - Characters `<>:"/\|?*` and control characters (code < 32) become "_".
 * - Trailing dots and spaces are removed.
 * - Windows reserved names (CON, PRN, AUX, NUL, COM1-COM9, LPT1-LPT9; case-insensitive, with or
 *   without extension) are prefixed with "_".
 * - Cut to at most 120 characters. An empty result becomes "_".
 */
export function sanitizeFileSegment(input: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control chars (code < 32) must be stripped from file-name segments by design.
  const replaced = input.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
  const trimmed = replaced.replace(/[. ]+$/, "");
  const dot = trimmed.indexOf(".");
  const baseName = dot === -1 ? trimmed : trimmed.slice(0, dot);
  const prefixed = WINDOWS_RESERVED_NAMES.test(baseName) ? `_${trimmed}` : trimmed;
  const cut = prefixed.slice(0, 120);
  return cut === "" ? "_" : cut;
}
