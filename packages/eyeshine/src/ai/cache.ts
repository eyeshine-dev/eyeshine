// On-disk cache of AI answers keyed by evidence, so re-runs are free and deterministic.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { hashParts } from "../core/hash";
import { type AiAnswer, AiAnswerSchema } from "../core/schema/ai";

export interface CacheEntry {
  version: 1;
  key: string;
  answer: AiAnswer;
  provider: string;
  model: string;
  /** ISO-8601. */
  createdAt: string;
}

export interface VerdictCache {
  /** Returns the entry, or null when missing, unreadable, not valid JSON, or not a valid entry (answer checked with AiAnswerSchema). */
  get(key: string): Promise<CacheEntry | null>;
  /** Stores an entry atomically (temporary file + rename). `createdAt` defaults to now. */
  set(entry: {
    key: string;
    answer: AiAnswer;
    provider: string;
    model: string;
    createdAt?: string;
  }): Promise<void>;
}

/**
 * Key of a verdict: `hashParts(["eyeshine-verdict-v1", kind, provider, model, prompt, ...images])` (64 hex chars), with
 * `temperature:<value>` before the images when the user chose one.
 */
export function verdictCacheKey(parts: {
  kind: string;
  provider: string;
  model: string;
  prompt: string;
  temperature?: number;
  images: readonly Uint8Array[];
}): string {
  return hashParts([
    "eyeshine-verdict-v1",
    parts.kind,
    parts.provider,
    parts.model,
    parts.prompt,
    ...(parts.temperature !== undefined ? [`temperature:${parts.temperature}`] : []),
    ...parts.images,
  ]);
}

/** File-system cache: entry `<dir>/<first two chars of key>/<key>.json` (2-space JSON). Directories are created on write. */
export function createVerdictCache(dir: string): VerdictCache {
  const CacheEntrySchema = z.object({
    version: z.literal(1),
    key: z.string(),
    answer: AiAnswerSchema,
    provider: z.string(),
    model: z.string(),
    createdAt: z.string(),
  });

  const entryPath = (key: string): string => join(dir, key.slice(0, 2), `${key}.json`);

  async function get(key: string): Promise<CacheEntry | null> {
    let raw: string;
    try {
      raw = await readFile(entryPath(key), "utf8");
    } catch {
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    const result = CacheEntrySchema.safeParse(parsed);
    return result.success ? result.data : null;
  }

  async function set(entry: {
    key: string;
    answer: AiAnswer;
    provider: string;
    model: string;
    createdAt?: string;
  }): Promise<void> {
    const stored: CacheEntry = {
      version: 1,
      key: entry.key,
      answer: entry.answer,
      provider: entry.provider,
      model: entry.model,
      createdAt: entry.createdAt ?? new Date().toISOString(),
    };
    const file = entryPath(entry.key);
    await mkdir(join(dir, entry.key.slice(0, 2)), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, JSON.stringify(stored, null, 2));
    await rename(tmp, file);
  }

  return { get, set };
}
