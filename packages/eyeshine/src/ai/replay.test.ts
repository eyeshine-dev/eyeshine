import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../core/hash";
import { cassetteKey, createReplayModel, UnansweredError } from "./replay";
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

const ANSWER = '{"equivalent":true,"category":"other","confidence":0.9,"explanation":"ok"}';

function innerModel(text = ANSWER): VisionModel & { calls: number } {
  const model = {
    provider: "openai-compatible",
    model: "qwen-vl",
    calls: 0,
    async complete() {
      model.calls++;
      return { text, usage: { inputTokens: 3 } };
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
      text: ANSWER,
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
      response: { text: ANSWER },
    });
    expect(Number.isNaN(Date.parse(cassette.recordedAt))).toBe(false);

    const player = createReplayModel({ cassetteDir: join(dir, "nested") });
    expect(player.model).toBe("replay");
    // The recorded model answered, whoever replays it: reports must not say "replay".
    expect(await player.complete(request)).toMatchObject({ text: ANSWER, model: "qwen-vl" });
    expect(await player.recorded?.(request)).toMatchObject({ text: ANSWER });
  });

  it("says which question has no recorded answer", async () => {
    const player = createReplayModel({ cassetteDir: dir, displayDir: "eyeshine/cassettes" });
    const error = await player.complete(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnansweredError);
    expect(error).toMatchObject({
      key: cassetteKey(request),
      message: "no recorded answer in eyeshine/cassettes",
    });
    expect(await player.recorded?.(request)).toBeNull();
  });

  it("does not record an answer that cannot be read: it would fail on every run", async () => {
    const inner = innerModel("I think it is fine");
    const auto = createReplayModel({ cassetteDir: dir, mode: "auto", inner });
    expect((await auto.complete(request)).text).toBe("I think it is fine");
    await auto.complete(request);
    expect(inner.calls).toBe(2);
    expect(await readdir(dir)).toEqual([]);
  });

  it("auto mode replays when possible and records otherwise", async () => {
    const inner = innerModel();
    const auto = createReplayModel({ cassetteDir: dir, mode: "auto", inner });
    await auto.complete(request);
    await auto.complete(request);
    expect(inner.calls).toBe(1);
    await expect(
      createReplayModel({ cassetteDir: dir, mode: "auto" }).complete({ ...request, system: "new" }),
    ).rejects.toThrow(UnansweredError);
  });

  it("requires an inner model to record", () => {
    expect(() => createReplayModel({ cassetteDir: dir, mode: "record" })).toThrow(TypeError);
  });
});
