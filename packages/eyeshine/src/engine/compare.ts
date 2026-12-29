// Deterministic comparison of two screenshots: perceptual pixel diff + region rules + change clusters.
import { findClusters } from "./clusters";
import { findDisplacement } from "./displacement";
import { clampRect } from "./image";
import { classifyPixels } from "./pixel-diff";
import {
  type CompareOptions,
  type CompareResult,
  type DiffMask,
  type DisplacementResult,
  type EngineRegion,
  PixelClass,
  type Rect,
  type RegionOutcome,
  type RgbaImage,
  type Shift,
} from "./types";

/** Counts DIFF pixels inside `rect` that are not masked yet. */
function countDiff(mask: DiffMask, rect: Rect): number {
  let n = 0;
  const { data, width } = mask;
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    let i = y * width + rect.x;
    const end = i + rect.width;
    for (; i < end; i++) if (data[i] === PixelClass.DIFF) n++;
  }
  return n;
}

/** Counts DIFF pixels inside the union of two rects. */
function countDiffUnion(mask: DiffMask, a: Rect, b: Rect): number {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  const shared = width > 0 && height > 0 ? countDiff(mask, { x, y, width, height }) : 0;
  return countDiff(mask, a) + countDiff(mask, b) - shared;
}

/** Marks every pixel inside `rect` as MASKED. */
function maskRect(mask: DiffMask, rect: Rect): void {
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    const start = y * mask.width + rect.x;
    mask.data.fill(PixelClass.MASKED, start, start + rect.width);
  }
}

function countClass(mask: DiffMask, cls: PixelClass): number {
  let n = 0;
  for (let i = 0; i < mask.data.length; i++) if (mask.data[i] === cls) n++;
  return n;
}

/** One explanation of a displacement: where the content was and is, and how well both places match. */
interface Move {
  match: DisplacementResult;
  /** From the baseline to the actual image. */
  shift: Shift;
  /** The other place of the content: `rect` is one end of the move. */
  other: Rect;
}

const moved = (rect: Rect, { dx, dy }: Shift): Rect => ({ ...rect, x: rect.x + dx, y: rect.y + dy });
const opposite = ({ dx, dy }: Shift): Shift => ({ dx: dx === 0 ? 0 : -dx, dy: dy === 0 ? 0 : -dy });

/**
 * Explains the differences of a displacement region as content that moved at most `maxShift` pixels.
 *
 * The content of `rect` in the ACTUAL image is searched in the baseline, because a selector is measured on the actual
 * image. Searching the other way round would compare the old background with the new one and leave the place that the
 * element left uncovered. A rect given by a person can also be the old place, so both directions are tried; among the
 * ones that match, the one that explains more changed pixels wins.
 */
function explainMove(
  region: EngineRegion,
  rect: Rect,
  baseline: RgbaImage,
  actual: RgbaImage,
  mask: DiffMask,
  options: CompareOptions,
): Move {
  const search = {
    maxShift: region.maxShift ?? 0,
    pixelThreshold: options.threshold,
    maxDiffRatio: region.maxDiffRatio ?? 0,
    ...(region.core ? { core: region.core } : {}),
  };
  const back = findDisplacement(actual, baseline, rect, search);
  const isNow: Move = { match: back, shift: opposite(back.shift), other: moved(rect, back.shift) };
  if (region.measured) return isNow;
  const forward = findDisplacement(baseline, actual, rect, search);
  const wasHere: Move = { match: forward, shift: forward.shift, other: moved(rect, forward.shift) };
  if (isNow.match.found !== wasHere.match.found) return isNow.match.found ? isNow : wasHere;
  if (!isNow.match.found) return isNow.match.diffPixels <= wasHere.match.diffPixels ? isNow : wasHere;
  const explained = (move: Move): number => {
    const other = clampRect(move.other, mask.width, mask.height);
    return other ? countDiffUnion(mask, rect, other) : 0;
  };
  return explained(isNow) >= explained(wasHere) ? isNow : wasHere;
}

function evaluateRegion(
  region: EngineRegion,
  baseline: RgbaImage,
  actual: RgbaImage,
  mask: DiffMask,
  options: CompareOptions,
): RegionOutcome {
  const rect = clampRect(region.rect, mask.width, mask.height);
  const base = { index: region.index, kind: region.kind, needsAi: false };
  if (!rect) {
    return { ...base, rect: { ...region.rect }, diffPixels: 0, totalPixels: 0, diffRatio: 0, passed: true };
  }
  const totalPixels = rect.width * rect.height;
  const diffPixels = countDiff(mask, rect);
  const diffRatio = diffPixels / totalPixels;
  const outcome: RegionOutcome = { ...base, rect, diffPixels, totalPixels, diffRatio, passed: true };

  switch (region.kind) {
    case "ignore":
      maskRect(mask, rect);
      return outcome;
    case "tolerance": {
      outcome.passed = diffRatio <= (region.maxDiffRatio ?? 0);
      if (outcome.passed) maskRect(mask, rect);
      return outcome;
    }
    case "displacement": {
      if (diffPixels === 0) {
        outcome.shift = { dx: 0, dy: 0 };
        maskRect(mask, rect);
        return outcome;
      }
      const move = explainMove(region, rect, baseline, actual, mask, options);
      outcome.shift = move.shift;
      if (!move.match.found) {
        outcome.passed = false;
        return outcome;
      }
      outcome.diffPixels = move.match.diffPixels;
      outcome.diffRatio = move.match.diffRatio;
      // Only the two places of the content: anything else that changed around it still counts.
      maskRect(mask, rect);
      const other = clampRect(move.other, mask.width, mask.height);
      if (other) maskRect(mask, other);
      return outcome;
    }
    case "ai": {
      maskRect(mask, rect);
      if (diffPixels > 0) {
        outcome.passed = false;
        outcome.needsAi = true;
      }
      return outcome;
    }
  }
}

/**
 * Compares a baseline and an actual screenshot.
 *
 * 1. Pixels are classified with a perceptual distance (`threshold`) and anti-aliasing detection.
 * 2. Regions are applied in the given order; pixels already handled by an earlier region are not counted again:
 *    - `ignore`: the area is masked.
 *    - `tolerance`: passes when its own diff ratio is <= `maxDiffRatio`; then masked.
 *    - `displacement`: passes when the content is the same as at most `maxShift` pixels away in the baseline (see
 *      explainMove); then the place where it was and the place where it is are masked.
 *    - `ai`: masked; when it contains differences it is reported with `needsAi: true` for the AI layer.
 * 3. Remaining differences are counted against `maxDiffRatio` and grouped into clusters.
 *
 * The images are never modified. When their sizes differ the result has status `size-mismatch`, `diffRatio` 1 and
 * no mask.
 */
export function compare(
  baseline: RgbaImage,
  actual: RgbaImage,
  regions: readonly EngineRegion[],
  options: CompareOptions,
): CompareResult {
  if (baseline.width !== actual.width || baseline.height !== actual.height) {
    const totalPixels = actual.width * actual.height;
    return {
      status: "size-mismatch",
      width: actual.width,
      height: actual.height,
      totalPixels,
      diffPixels: totalPixels,
      aaPixels: 0,
      diffRatio: 1,
      regions: [],
      clusters: [],
      mask: null,
    };
  }

  const {
    mask,
    diffPixels: rawDiff,
    aaPixels,
  } = classifyPixels(baseline, actual, {
    threshold: options.threshold,
    includeAA: options.includeAA,
  });
  const outcomes = regions.map((region) => evaluateRegion(region, baseline, actual, mask, options));

  const totalPixels = mask.width * mask.height;
  const diffPixels = countClass(mask, PixelClass.DIFF);
  const diffRatio = totalPixels === 0 ? 0 : diffPixels / totalPixels;
  const clusters =
    diffPixels > 0
      ? findClusters(mask, { classes: [PixelClass.DIFF], mergeDistance: options.clusterMergeDistance })
      : [];

  const deterministicFailure =
    diffRatio > options.maxDiffRatio || outcomes.some((o) => !o.passed && !o.needsAi);
  const status = deterministicFailure
    ? "different"
    : outcomes.some((o) => o.needsAi)
      ? "needs-ai"
      : rawDiff === 0 && aaPixels === 0
        ? "identical"
        : "equivalent";

  return {
    status,
    width: mask.width,
    height: mask.height,
    totalPixels,
    diffPixels,
    aaPixels,
    diffRatio,
    regions: outcomes,
    clusters,
    mask,
  };
}
