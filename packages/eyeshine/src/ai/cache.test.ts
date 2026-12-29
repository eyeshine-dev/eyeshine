import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hashParts } from "../core/hash";
import { createVerdictCache, verdictCacheKey } from "./cache";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "eyeshine-cache-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const answer = {
  equivalent: true,
  category: "dynamic-content" as const,
  confidence: 0.9,
  explanation: "Clock changed",
};

describe("verdictCacheKey", () => {
  it("hashes kind, provider, model, prompt and images", () => {
    const parts = {
      kind: "region",
      provider: "p",
      model: "m",
      prompt: "rule",
      images: [new Uint8Array([1]), new Uint8Array([2])],
    };
    expect(verdictCacheKey(parts)).toBe(
      hashParts([
        "eyeshine-verdict-v1",
        "region",
        "p",
        "m",
        "rule",
        new Uint8Array([1]),
        new Uint8Array([2]),
      ]),
    );
    expect(verdictCacheKey({ ...parts, model: "other" })).not.toBe(verdictCacheKey(parts));
    // Answers to another temperature are asked again; the ones of the default keep their key.
    const keys = [undefined, 0, 0.5].map((temperature) =>
      verdictCacheKey(temperature === undefined ? parts : { ...parts, temperature }),
    );
    expect(new Set(keys).size).toBe(3);
  });
});

describe("createVerdictCache", () => {
  it("stores and reads entries in sharded folders", async () => {
    const cache = createVerdictCache(join(dir, "ai"));
    const key = "abcdef0123456789";
    expect(await cache.get(key)).toBeNull();
    await cache.set({ key, answer, provider: "p", model: "m", createdAt: "2026-12-14T10:00:00.000Z" });
    expect(await cache.get(key)).toEqual({
      version: 1,
      key,
      answer,
      provider: "p",
      model: "m",
      createdAt: "2026-12-14T10:00:00.000Z",
    });
    expect(await readdir(join(dir, "ai", "ab"))).toEqual([`${key}.json`]);
  });

  it("defaults createdAt to now", async () => {
    const cache = createVerdictCache(dir);
    await cache.set({ key: "ffee", answer, provider: "p", model: "m" });
    const entry = await cache.get("ffee");
    expect(Math.abs(Date.parse(entry?.createdAt ?? "") - Date.now())).toBeLessThan(5000);
  });

  it("treats corrupt entries as missing", async () => {
    const cache = createVerdictCache(dir);
    await mkdir(join(dir, "aa"), { recursive: true });
    await writeFile(join(dir, "aa", "aa1.json"), "{not json");
    await writeFile(
      join(dir, "aa", "aa2.json"),
      JSON.stringify({ version: 1, key: "aa2", answer: { equivalent: "maybe" } }),
    );
    expect(await cache.get("aa1")).toBeNull();
    expect(await cache.get("aa2")).toBeNull();
  });
});
