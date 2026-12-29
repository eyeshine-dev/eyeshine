// Per-pixel perceptual classification on top of pixelmatch.
import pixelmatch from "pixelmatch";

import type { DiffMask, RgbaImage } from "./types";
import { PixelClass } from "./types";

export interface ClassifyOptions {
  /** pixelmatch threshold, 0..1 (smaller = more sensitive). */
  threshold: number;
  /** Count anti-aliased pixels as differences (they are then classified DIFF). */
  includeAA: boolean;
}

export interface PixelClassification {
  /** One byte per pixel: 0 SAME, 1 DIFF, 2 ANTIALIAS (never 3 here). */
  mask: DiffMask;
  /** Number of DIFF pixels — equal to pixelmatch's return value for the same threshold/includeAA. */
  diffPixels: number;
  /** Number of ANTIALIAS pixels (always 0 when includeAA is true). */
  aaPixels: number;
}

/**
 * pixelmatch builds Uint32Array views over the input buffers, which throws when a view does not
 * start on a 4-byte boundary; unaligned inputs are copied first so the originals are never touched.
 */
function toAlignedCopy(data: Uint8Array): Uint8Array {
  return data.byteOffset % 4 === 0 ? data : data.slice();
}

/**
 * Classifies every pixel of two same-size images with pixelmatch's perceptual distance and anti-aliasing detection.
 * Inputs are never modified.
 * @throws {RangeError} when the images do not have the same width and height.
 */
export function classifyPixels(
  baseline: RgbaImage,
  actual: RgbaImage,
  options: ClassifyOptions,
): PixelClassification {
  const { width, height } = baseline;
  if (actual.width !== width || actual.height !== height) {
    throw new RangeError(
      `baseline and actual image sizes differ: ${width}x${height} vs ${actual.width}x${actual.height}`,
    );
  }

  const len = width * height;
  // diffMask would keep anti-aliased pixels out of the output, so classify from an explicit RGBA
  // buffer instead: diffs are painted red (diffColor and diffColorAlt), anti-aliased pixels blue
  // (aaColor) and unchanged pixels white (alpha 0). With includeAA, pixelmatch paints AA pixels
  // with diffColor, so no blue pixel can appear and aaPixels stays 0.
  const output = new Uint8Array(len * 4);
  const img1 = toAlignedCopy(baseline.data);
  const img2 = toAlignedCopy(actual.data);
  const diffPixels = pixelmatch(img1, img2, output, width, height, {
    threshold: options.threshold,
    includeAA: options.includeAA,
    alpha: 0,
    diffColor: [255, 0, 0],
    diffColorAlt: [255, 0, 0],
    aaColor: [0, 0, 255],
    diffMask: false,
  });

  const mask = new Uint8Array(len);
  let aaPixels = 0;
  for (let i = 0, p = 0; i < len; i++, p += 4) {
    const r = output[p];
    const g = output[p + 1];
    const b = output[p + 2];
    if (r === 255 && g === 0 && b === 0) {
      mask[i] = PixelClass.DIFF;
    } else if (r === 0 && g === 0 && b === 255) {
      mask[i] = PixelClass.ANTIALIAS;
      aaPixels++;
    }
  }

  return { mask: { width, height, data: mask }, diffPixels, aaPixels };
}
