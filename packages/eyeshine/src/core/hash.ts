// Content hashes used for cache keys and review evidence.

import { createHash } from "node:crypto";

/** Lowercase hex SHA-256 of bytes or of a UTF-8 string. */
export function sha256Hex(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * Hash of an ordered list of parts, unambiguous with respect to part boundaries:
 * sha256Hex of the concatenation of the raw 32-byte SHA-256 digests of every part.
 * An empty list hashes the empty byte string.
 * Example: hashParts(["ab", "c"]) !== hashParts(["a", "bc"]).
 */
export function hashParts(parts: readonly (Uint8Array | string)[]): string {
  const hash = createHash("sha256");
  for (const part of parts) {
    hash.update(createHash("sha256").update(part).digest());
  }
  return hash.digest("hex");
}

/** Short form of a hex hash: its first `length` characters (default 12). */
export function shortHash(hex: string, length = 12): string {
  return hex.slice(0, length);
}
