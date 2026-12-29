// Finds where the content of a baseline region moved to in the actual image.
import type { DisplacementResult, Rect, RgbaImage } from "./types";

export interface FindDisplacementOptions {
  /** Search radius in image pixels: offsets dx, dy ∈ [-maxShift, maxShift]. Integer >= 0. */
  maxShift: number;
  /**
   * Per-pixel tolerance, 0..1. Two pixels differ when, for any of the R, G, B or A channels,
   * |a - b| > Math.round(pixelThreshold * 255). Default 0.1.
   */
  pixelThreshold?: number;
  /** A match is `found` when diffPixels / comparedPixels <= maxDiffRatio. Default 0. */
  maxDiffRatio?: number;
  /**
   * The part of `rect` that must stay inside the image at every offset; what surrounds it (a shadow) may be cut off by
   * the edge, and is then compared as far as it can be seen. Default: the whole `rect`.
   */
  core?: Rect;
}

/**
 * Reads one channel byte at `index`. Every index used by the search is validated to lie
 * inside the images before scanning starts, so the fallback never applies at runtime;
 * it only satisfies `noUncheckedIndexedAccess`.
 */
function channelAt(data: Uint8Array, index: number): number {
  return data[index] ?? 0;
}

/**
 * Searches the offset (dx, dy) at which the baseline pixels inside `rect` best match the actual image,
 * i.e. compares baseline[rect] with actual[rect shifted by (dx, dy)].
 *
 * Rules:
 * - Only offsets whose shifted `core` lies fully inside the actual image are candidates; pixels of the shifted rect
 *   outside it are not compared.
 * - The best candidate has the fewest differing pixels. Ties are broken by the smallest
 *   |dx| + |dy|, then the smallest |dy|, then the smallest |dx|, then dy ascending, then dx ascending.
 *   (So (0,0) wins every tie it takes part in.)
 * - The result must be identical to an exhaustive search over every candidate offset. Early
 *   abandoning a candidate once it can no longer beat the current best is allowed and expected.
 * - If (0,0) has zero differing pixels, return it immediately.
 * - `found` is `diffPixels / comparedPixels <= maxDiffRatio`.
 *
 * @throws {RangeError} when `rect` is not fully inside the baseline image or `core` not inside `rect`, has a non-positive size,
 *   when the images have different sizes, or when `maxShift` is negative or not an integer.
 */
export function findDisplacement(
  baseline: RgbaImage,
  actual: RgbaImage,
  rect: Rect,
  options: FindDisplacementOptions,
): DisplacementResult {
  const { maxShift, pixelThreshold = 0.1, maxDiffRatio = 0, core = rect } = options;

  if (baseline.width !== actual.width || baseline.height !== actual.height) {
    throw new RangeError(
      `baseline and actual image sizes differ: ${baseline.width}x${baseline.height} vs ${actual.width}x${actual.height}`,
    );
  }
  if (!Number.isInteger(maxShift) || maxShift < 0) {
    throw new RangeError(`maxShift must be an integer >= 0, got ${maxShift}`);
  }
  if (rect.width <= 0 || rect.height <= 0) {
    throw new RangeError(`rect must have positive width and height, got ${rect.width}x${rect.height}`);
  }
  if (
    rect.x < 0 ||
    rect.y < 0 ||
    rect.x + rect.width > baseline.width ||
    rect.y + rect.height > baseline.height
  ) {
    throw new RangeError("rect must lie fully inside the baseline image");
  }
  if (
    core.width <= 0 ||
    core.height <= 0 ||
    core.x < rect.x ||
    core.y < rect.y ||
    core.x + core.width > rect.x + rect.width ||
    core.y + core.height > rect.y + rect.height
  ) {
    throw new RangeError("core must lie inside rect");
  }

  const threshold = Math.round(pixelThreshold * 255);
  const bData = baseline.data;
  const aData = actual.data;
  const stride = baseline.width * 4;

  // Candidate offsets whose shifted core lies fully inside the actual image,
  // sorted by the tie-break order (smallest |dx|+|dy|, then |dy|, then |dx|, then dy, then dx),
  // so the first candidate reaching the winning count is also the exhaustive-search winner.
  const candidates: Array<{ dx: number; dy: number }> = [];
  for (let dy = -maxShift; dy <= maxShift; dy++) {
    if (core.y + dy < 0 || core.y + dy + core.height > actual.height) continue;
    for (let dx = -maxShift; dx <= maxShift; dx++) {
      if (core.x + dx < 0 || core.x + dx + core.width > actual.width) continue;
      candidates.push({ dx, dy });
    }
  }
  candidates.sort((a, b) => {
    const distA = Math.abs(a.dx) + Math.abs(a.dy);
    const distB = Math.abs(b.dx) + Math.abs(b.dy);
    if (distA !== distB) return distA - distB;
    const absDyA = Math.abs(a.dy);
    const absDyB = Math.abs(b.dy);
    if (absDyA !== absDyB) return absDyA - absDyB;
    const absDxA = Math.abs(a.dx);
    const absDxB = Math.abs(b.dx);
    if (absDxA !== absDxB) return absDxA - absDxB;
    if (a.dy !== b.dy) return a.dy - b.dy;
    return a.dx - b.dx;
  });

  let best = Number.POSITIVE_INFINITY;
  let bestDx = 0;
  let bestDy = 0;
  let comparedPixels = rect.width * rect.height;

  for (const { dx, dy } of candidates) {
    // The part of the rect that is inside the actual image at this offset.
    const left = Math.max(rect.x, -dx);
    const top = Math.max(rect.y, -dy);
    const right = Math.min(rect.x + rect.width, actual.width - dx);
    const bottom = Math.min(rect.y + rect.height, actual.height - dy);
    const rowBytes = (right - left) * 4;
    const bRow0 = top * stride + left * 4;
    const aRow0 = (top + dy) * stride + (left + dx) * 4;
    let diff = 0;
    let abandoned = false;
    for (let row = 0; row < bottom - top && !abandoned; row++) {
      const bOff = bRow0 + row * stride;
      const aOff = aRow0 + row * stride;
      for (let i = 0; i < rowBytes; i += 4) {
        const bi = bOff + i;
        const ai = aOff + i;
        if (
          Math.abs(channelAt(bData, bi) - channelAt(aData, ai)) > threshold ||
          Math.abs(channelAt(bData, bi + 1) - channelAt(aData, ai + 1)) > threshold ||
          Math.abs(channelAt(bData, bi + 2) - channelAt(aData, ai + 2)) > threshold ||
          Math.abs(channelAt(bData, bi + 3) - channelAt(aData, ai + 3)) > threshold
        ) {
          // Abandon as soon as the count can no longer beat `best`: earlier candidates win ties.
          if (++diff >= best) {
            abandoned = true;
            break;
          }
        }
      }
    }
    if (abandoned) continue;
    best = diff;
    bestDx = dx;
    bestDy = dy;
    comparedPixels = (right - left) * (bottom - top);
    if (best === 0) break;
  }

  const diffRatio = best / comparedPixels;
  return {
    found: diffRatio <= maxDiffRatio,
    // `=== 0 ? 0` normalizes a possible -0 (e.g. `-maxShift` with maxShift 0) to +0.
    shift: { dx: bestDx === 0 ? 0 : bestDx, dy: bestDy === 0 ? 0 : bestDy },
    diffPixels: best,
    comparedPixels,
    diffRatio,
  };
}
