// What a review decision is about: the differences that a comparison found, not every pixel of the capture.
import { type CompareResult, PixelClass, type RgbaImage } from "../engine/types";
import { hashParts, sha256Hex } from "./hash";

/** Bytes written per changed pixel: its position (4, little endian) and its colour in the capture (4). */
const ENTRY = 8;

/**
 * Evidence hash of a comparison: the baseline and the changed pixels that no region handled, with their position and
 * colour. What is inside a region that passed (an ignored clock, an offer that the AI accepted) is not part of it, nor
 * the differences below the threshold: they do not make the check fail, so they must not void a decision about the
 * ones that do. Any other changed pixel gives another hash.
 *
 * When the sizes differ regions are not applied, and the evidence is the whole capture.
 */
export function evidenceHashOf(input: {
  /** sha256Hex of the baseline PNG. */
  baselineHash: string;
  /** Capture as taken (PNG). */
  actualPng: Uint8Array;
  actual: RgbaImage;
  comparison: Pick<CompareResult, "mask" | "diffPixels">;
}): string {
  const { baselineHash, actual, comparison } = input;
  const { mask } = comparison;
  if (mask === null) return hashParts(["eyeshine-evidence-size", baselineHash, sha256Hex(input.actualPng)]);
  const bytes = new Uint8Array(comparison.diffPixels * ENTRY);
  const view = new DataView(bytes.buffer);
  let at = 0;
  for (let i = 0; i < mask.data.length; i++) {
    if (mask.data[i] !== PixelClass.DIFF) continue;
    view.setUint32(at, i, true);
    bytes.set(actual.data.subarray(i * 4, i * 4 + 4), at + 4);
    at += ENTRY;
  }
  return hashParts(["eyeshine-evidence-v2", baselineHash, bytes]);
}
