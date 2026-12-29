import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../core/hash";
import { cassetteKey, createReplayModel } from "./replay";
import type { VisionModel, VisionRequest } from "./types";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "eyeshine-cassettes-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const PNG = new Uint8Array([1, 2, 3]);
const request: VisionRequest = {
  system: "judge",
  parts: [
    { type: "text", text: "rule" },
    { type: "image", png: PNG, label: "Baseline" },
  ],
  responseSchema: { type: "object" },
};

function innerModel(): VisionModel & { calls: number } {
  const model = {
    provider: "openai-compatible",
    model: "qwen-vl",
    calls: 0,
    async complete() {
      model.calls++;
      return { text: '{"equivalent":true}', usage: { inputTokens: 3 } };
    },
  };
  return model;
}

describe("cassetteKey", () => {
  it("uses the evidence key instead of the images when there is one", () => {
    const keyed = { ...request, evidenceKey: "k1" };
    const other: VisionRequest["parts"] = [
      { type: "text", text: "rule" },
      { type: "image", png: new Uint8Array([9]), label: "Baseline" },
    ];
    expect(cassetteKey(keyed)).not.toBe(cassetteKey(request));
    expect(cassetteKey({ ...keyed, parts: other })).toBe(cassetteKey(keyed));
    expect(cassetteKey({ ...keyed, evidenceKey: "k2" })).not.toBe(cassetteKey(keyed));
    expect(cassetteKey({ ...keyed, system: "other" })).not.toBe(cassetteKey(keyed));
  });

  it("is a 24-char hex key sensitive to every part of the request", () => {
    const key = cassetteKey(request);
    expect(key).toMatch(/^[0-9a-f]{24}$/);
    expect(cassetteKey({ ...request })).toBe(key);
    expect(cassetteKey({ ...request, system: "other" })).not.toBe(key);
    expect(
      cassetteKey({
        ...request,
        parts: [
          { type: "text", text: "rule" },
          { type: "image", png: new Uint8Array([9]), label: "Baseline" },
        ],
      }),
    ).not.toBe(key);
    expect(
      cassetteKey({
        ...request,
        parts: [
          { type: "text", text: "rule" },
          { type: "image", png: PNG, label: "Actual" },
        ],
      }),
    ).not.toBe(key);
    expect(cassetteKey({ ...request, responseSchema: undefined })).not.toBe(key);
    expect(cassetteKey({ ...request, temperature: 0.7 })).toBe(key);
  });
});

describe("createReplayModel", () => {
  it("records and then replays", async () => {
    const inner = innerModel();
    const recorder = createReplayModel({ cassetteDir: join(dir, "nested"), mode: "record", inner });
    expect([recorder.provider, recorder.model]).toEqual(["replay", "qwen-vl"]);
    expect(await recorder.complete(request)).toEqual({
      text: '{"equivalent":true}',
      usage: { inputTokens: 3 },
    });
    expect(inner.calls).toBe(1);

    const key = cassetteKey(request);
    expect(await readdir(join(dir, "nested"))).toEqual([`${key}.json`]);
    const raw = await readFile(join(dir, "nested", `${key}.json`), "utf8");
    expect(raw.endsWith("\n")).toBe(true);
    const cassette = JSON.parse(raw);
    expect(cassette).toMatchObject({
      version: 1,
      key,
      provider: "openai-compatible",
      model: "qwen-vl",
      request: { system: "judge", texts: ["rule"], images: [sha256Hex(PNG)] },
      response: { text: '{"equivalent":true}' },
    });
    expect(Number.isNaN(Date.parse(cassette.recordedAt))).toBe(false);

    const player = createReplayModel({ cassetteDir: join(dir, "nested") });
    expect(player.model).toBe("replay");
    expect((await player.complete(request)).text).toBe('{"equivalent":true}');
  });

  it("fails clearly when a cassette is missing", async () => {
    const player = createReplayModel({ cassetteDir: dir });
    await expect(player.complete(request)).rejects.toThrow(
      `No cassette for request ${cassetteKey(request)} in ${dir}`,
    );
    await expect(
      createReplayModel({ cassetteDir: dir, displayDir: "eyeshine/cassettes" }).complete(request),
    ).rejects.toThrow(`No cassette for request ${cassetteKey(request)} in eyeshine/cassettes`);
  });

  it("auto mode replays when possible and records otherwise", async () => {
    const inner = innerModel();
    const auto = createReplayModel({ cassetteDir: dir, mode: "auto", inner });
    await auto.complete(request);
    await auto.complete(request);
    expect(inner.calls).toBe(1);
    await expect(
      createReplayModel({ cassetteDir: dir, mode: "auto" }).complete({ ...request, system: "new" }),
    ).rejects.toThrow(/No cassette/);
  });

  it("requires an inner model to record", () => {
    expect(() => createReplayModel({ cassetteDir: dir, mode: "record" })).toThrow(TypeError);
  });
});
