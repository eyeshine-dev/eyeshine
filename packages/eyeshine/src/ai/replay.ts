// Deterministic AI for CI and tests: replays recorded model responses ("cassettes"), or records them.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { hashParts, sha256Hex } from "../core/hash";
import type { VisionModel, VisionRequest, VisionResponse } from "./types";

export interface Cassette {
  version: 1;
  key: string;
  provider: string;
  model: string;
  request: {
    system: string;
    /** Text parts, in order. */
    texts: string[];
    /** sha256Hex of every image part, in order. */
    images: string[];
  };
  response: VisionResponse;
  /** ISO-8601. */
  recordedAt: string;
}

export interface ReplayOptions {
  cassetteDir: string;
  /** Directory shown in messages (default cassetteDir); keeps machine paths out of reports. */
  displayDir?: string;
  /** "replay" (default): only recorded answers; "record": always call `inner` and save; "auto": replay, else record. */
  mode?: "replay" | "record" | "auto";
  /** Real model used to record. Required for "record". */
  inner?: VisionModel;
}

/**
 * Stable key of a request, independent of the model:
 * the first 24 hex characters of `hashParts(["eyeshine-cassette-v1", system, ...partsAsHashable,
 * JSON.stringify(responseSchema ?? null)])` where each text part becomes the string `"t:" + text` and each image part
 * its PNG bytes. Image labels are included as text parts `"l:" + label` placed before their image. When the request
 * has an `evidenceKey`, `"e:" + evidenceKey` follows the system prompt and the PNG bytes are left out.
 */
export function cassetteKey(request: VisionRequest): string {
  const parts: (string | Uint8Array)[] = ["eyeshine-cassette-v1", request.system];
  if (request.evidenceKey !== undefined) parts.push(`e:${request.evidenceKey}`);
  for (const part of request.parts) {
    if (part.type === "text") {
      parts.push(`t:${part.text}`);
    } else {
      if (part.label !== undefined) {
        parts.push(`l:${part.label}`);
      }
      if (request.evidenceKey === undefined) parts.push(part.png);
    }
  }
  parts.push(JSON.stringify(request.responseSchema ?? null));
  return hashParts(parts).slice(0, 24);
}

/**
 * VisionModel backed by cassette files `<cassetteDir>/<key>.json` (2-space JSON, trailing newline).
 * - `provider` is "replay"; `model` is `inner?.model ?? "replay"`.
 * - replay: returns the stored `response`; throws `Error("No cassette for request <key> in <cassetteDir>")` when the
 *   file is missing.
 * - record: calls `inner.complete(request)`, writes the cassette (directories created, atomic write via temporary file
 *   + rename) with `provider`/`model` of the inner model, and returns the response.
 * - auto: replay when the file exists, otherwise record when `inner` is set, otherwise the replay error.
 * @throws {TypeError} at creation when mode is "record" and there is no inner model.
 */
export function createReplayModel(options: ReplayOptions): VisionModel {
  const mode = options.mode ?? "replay";
  const inner = options.inner;
  if (mode === "record" && !inner) {
    throw new TypeError('createReplayModel: mode "record" requires an inner model');
  }

  async function record(request: VisionRequest, key: string): Promise<VisionResponse> {
    const model = inner;
    if (!model) {
      throw new TypeError("Replay model needs an inner model to record");
    }
    const response = await model.complete(request);
    const texts: string[] = [];
    const images: string[] = [];
    for (const part of request.parts) {
      if (part.type === "text") {
        texts.push(part.text);
      } else {
        images.push(sha256Hex(part.png));
      }
    }
    const cassette: Cassette = {
      version: 1,
      key,
      provider: model.provider,
      model: model.model,
      request: { system: request.system, texts, images },
      response,
      recordedAt: new Date().toISOString(),
    };
    const file = join(options.cassetteDir, `${key}.json`);
    await mkdir(options.cassetteDir, { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, `${JSON.stringify(cassette, null, 2)}\n`);
    await rename(tmp, file);
    return response;
  }

  async function complete(request: VisionRequest): Promise<VisionResponse> {
    const key = cassetteKey(request);
    if (mode === "record") {
      return record(request, key);
    }
    const file = join(options.cassetteDir, `${key}.json`);
    let raw: string;
    try {
      raw = await readFile(file, "utf8");
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
      if (mode === "auto" && inner) {
        return record(request, key);
      }
      throw new Error(`No cassette for request ${key} in ${options.displayDir ?? options.cassetteDir}`);
    }
    const cassette = JSON.parse(raw) as Cassette;
    return cassette.response;
  }

  return { provider: "replay", model: inner?.model ?? "replay", complete };
}
