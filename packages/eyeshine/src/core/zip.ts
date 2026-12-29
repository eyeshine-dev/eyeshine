// Minimal, defensive ZIP reader for CI artifacts (`eyeshine ui --from <file.zip>`): no dependencies, stored and
// deflated entries only, hard limits against zip bombs and path tricks.
import { inflateRawSync } from "node:zlib";

export interface ZipEntry {
  /** Normalised relative path ("/" separators). Directories are not returned. */
  name: string;
  data: Uint8Array;
}

export interface ZipLimits {
  /** Maximum number of entries (files and directories). Default 10 000. */
  maxEntries?: number;
  /** Maximum total uncompressed size in bytes. Default 1 GiB. */
  maxTotalBytes?: number;
  /** Maximum uncompressed/compressed ratio of one entry. Default 200. */
  maxRatio?: number;
}

/** Thrown for every problem with the archive; `message` says what. */
export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipError";
  }
}

/** Throws `message` when `offset`..`offset + size` runs past the end of the buffer. */
function checkBounds(offset: number, size: number, limit: number, message: string): void {
  if (offset + size > limit) {
    throw new ZipError(message);
  }
}

/**
 * Safe relative path of an entry name, or null when the name must be rejected: backslashes are treated as "/";
 * rejected when absolute ("/…" or a drive letter like "C:"), when any segment is "..", or when nothing remains after
 * dropping empty and "." segments ("a//./b" → "a/b"; "./" → null).
 */
export function safeEntryName(name: string): string | null {
  const normalised = name.replace(/\\/g, "/");
  if (normalised.startsWith("/") || /^[A-Za-z]:/.test(normalised)) {
    return null;
  }
  const kept: string[] = [];
  for (const part of normalised.split("/")) {
    if (part === "..") {
      return null;
    }
    if (part !== "" && part !== ".") {
      kept.push(part);
    }
  }
  return kept.length === 0 ? null : kept.join("/");
}

/**
 * Reads every file of a ZIP archive, using the CENTRAL DIRECTORY (never the local headers' sizes, which are zero when
 * bit 3 "data descriptor" is set):
 *
 * 1. Find the End Of Central Directory record (signature 0x06054b50) by scanning backwards from the end (it may be
 *    followed by a comment of up to 65 535 bytes) → entry count (offset 10, u16), central directory size (12, u32)
 *    and offset (16, u32). Not found → ZipError("Not a ZIP archive"). Count or offset 0xFFFF/0xFFFFFFFF →
 *    ZipError("ZIP64 archives are not supported").
 * 2. count > maxEntries → ZipError("Too many entries (<count>)").
 * 3. For each central directory record (signature 0x02014b50, else ZipError("Corrupt central directory")): flags (8),
 *    method (10), compressed size (20, u32), uncompressed size (24, u32), name length (28), extra length (30), comment
 *    length (32), local header offset (42, u32), name at 46 (UTF-8 when flag bit 11 is set, else latin1).
 *    - names ending with "/" are directories: skipped (not returned);
 *    - flag bit 0 (encrypted) → ZipError("Encrypted entries are not supported: <name>");
 *    - safeEntryName(name) null → ZipError("Unsafe entry name: <name>");
 *    - running total of uncompressed sizes > maxTotalBytes → ZipError("Archive too large");
 *    - compressed > 0 and uncompressed / compressed > maxRatio → ZipError("Suspicious compression ratio: <name>").
 * 4. Data: local header at the offset (signature 0x04034b50, else ZipError("Corrupt local header: <name>")); data
 *    starts at offset + 30 + local name length (26, u16) + local extra length (28, u16), and is `compressed size`
 *    bytes long. Method 0 = stored, 8 = inflateRawSync with `maxOutputLength` = the uncompressed size; any other →
 *    ZipError("Unsupported compression method <m>: <name>"). Inflate errors → ZipError("Corrupt data: <name>").
 *    The result length must equal the uncompressed size, else ZipError("Size mismatch: <name>").
 * 5. Duplicate safe names → ZipError("Duplicate entry: <name>").
 * Entries are returned in central-directory order.
 */
export function readZip(archive: Uint8Array, limits: ZipLimits = {}): ZipEntry[] {
  const maxEntries = limits.maxEntries ?? 10_000;
  const maxTotalBytes = limits.maxTotalBytes ?? 1024 ** 3;
  const maxRatio = limits.maxRatio ?? 200;
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const utf8Decoder = new TextDecoder("utf-8");
  const latin1Decoder = new TextDecoder("latin1");

  // 1. End Of Central Directory record, scanning backwards (a comment of up to 65 535 bytes may follow it).
  let eocd = -1;
  const firstSearch = Math.max(0, archive.length - 22 - 65535);
  for (let i = archive.length - 22; i >= firstSearch; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) {
    throw new ZipError("Not a ZIP archive");
  }
  const entryCount = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  if (entryCount === 0xffff || centralOffset === 0xffffffff) {
    throw new ZipError("ZIP64 archives are not supported");
  }
  checkBounds(centralOffset, centralSize, archive.length, "Corrupt central directory");

  // 2. Entry count limit (directories included).
  if (entryCount > maxEntries) {
    throw new ZipError(`Too many entries (${entryCount})`);
  }

  const entries: ZipEntry[] = [];
  const seen = new Set<string>();
  let totalUncompressed = 0;
  let pos = centralOffset;

  for (let index = 0; index < entryCount; index++) {
    // 3. Central directory record.
    checkBounds(pos, 46, archive.length, "Corrupt central directory");
    if (view.getUint32(pos, true) !== 0x02014b50) {
      throw new ZipError("Corrupt central directory");
    }
    const flags = view.getUint16(pos + 8, true);
    const method = view.getUint16(pos + 10, true);
    const compressed = view.getUint32(pos + 20, true);
    const uncompressed = view.getUint32(pos + 24, true);
    const nameLength = view.getUint16(pos + 28, true);
    const extraLength = view.getUint16(pos + 30, true);
    const commentLength = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    checkBounds(pos + 46, nameLength, archive.length, "Corrupt central directory");
    const nameBytes = archive.subarray(pos + 46, pos + 46 + nameLength);
    const name = (flags & 0x0800) === 0 ? latin1Decoder.decode(nameBytes) : utf8Decoder.decode(nameBytes);
    pos += 46 + nameLength + extraLength + commentLength;

    if (name.endsWith("/")) {
      continue; // directory: not returned
    }
    if ((flags & 0x0001) !== 0) {
      throw new ZipError(`Encrypted entries are not supported: ${name}`);
    }
    const safe = safeEntryName(name);
    if (safe === null) {
      throw new ZipError(`Unsafe entry name: ${name}`);
    }
    totalUncompressed += uncompressed;
    if (totalUncompressed > maxTotalBytes) {
      throw new ZipError("Archive too large");
    }
    if (compressed > 0 && uncompressed / compressed > maxRatio) {
      throw new ZipError(`Suspicious compression ratio: ${name}`);
    }

    // 4. Data, located through the local header (sizes come from the central directory: bit 3 "data descriptor"
    // makes the local ones zero).
    checkBounds(localOffset, 30, archive.length, `Corrupt local header: ${name}`);
    if (view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new ZipError(`Corrupt local header: ${name}`);
    }
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    checkBounds(dataStart, compressed, archive.length, `Corrupt local header: ${name}`);

    let data: Uint8Array;
    if (method === 0) {
      data = archive.slice(dataStart, dataStart + compressed);
    } else if (method === 8) {
      try {
        const inflated = inflateRawSync(archive.subarray(dataStart, dataStart + compressed), {
          maxOutputLength: Math.max(1, uncompressed),
        });
        data = new Uint8Array(inflated);
      } catch {
        throw new ZipError(`Corrupt data: ${name}`);
      }
    } else {
      throw new ZipError(`Unsupported compression method ${method}: ${name}`);
    }
    if (data.length !== uncompressed) {
      throw new ZipError(`Size mismatch: ${name}`);
    }

    // 5. Duplicate safe names.
    if (seen.has(safe)) {
      throw new ZipError(`Duplicate entry: ${name}`);
    }
    seen.add(safe);
    entries.push({ name: safe, data });
  }

  return entries;
}
