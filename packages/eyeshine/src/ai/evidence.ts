// Evidence images sent to vision models: labelled crops at native resolution and a downscaled overview.
import { hashParts } from "../core/hash";
import { composeHorizontal, cropWithPadding } from "../engine/diff-image";
import { cropImage, encodePng } from "../engine/image";
import { fitWithin } from "../engine/resize";
import type { Rect, RgbaImage } from "../engine/types";
import type { ContentPart } from "./types";

export interface EvidenceSource {
  baseline: RgbaImage;
  actual: RgbaImage;
  /** Diff visualisation (from renderDiff) with the size of `actual`; null when unavailable. */
  diff: RgbaImage | null;
}

export interface CropEvidenceOptions {
  /** Context pixels added on every side of the rect. Default 16. */
  padding?: number;
  /** Longest side of each crop; bigger crops are downscaled with fitWithin. Default 1024. */
  maxSide?: number;
}

/** Legend of the diff visualisation, included in the diff image label. */
export const DIFF_LEGEND = "red = changed pixels, yellow = anti-aliasing, blue = handled by a region rule";

/** Label of the overview image. */
export const OVERVIEW_LABEL = "Overview — baseline (left), actual (right)";

/**
 * Labelled crops of one area of the screenshot.
 *
 * 1. `cropWithPadding(source.baseline, rect, padding)` gives the clipped rect that is actually used.
 * 2. The actual image (and the diff when not null) are cropped at that same rect with `cropImage`.
 * 3. Every crop is downscaled with `fitWithin(crop, maxSide)` and encoded with `encodePng`.
 *
 * Returns, in this order:
 * - `{ type: "image", label: `${label} — baseline`, png }`
 * - `{ type: "image", label: `${label} — actual`, png }`
 * - only when `source.diff` is not null: `{ type: "image", label: `${label} — diff (${DIFF_LEGEND})`, png, optional: true }`
 *
 * @throws {RangeError} when baseline and actual sizes differ (message mentions both sizes), when the diff size differs
 *   from the actual size, or when the rect does not overlap the image (from cropWithPadding).
 */
export function cropEvidence(
  source: EvidenceSource,
  rect: Rect,
  label: string,
  options: CropEvidenceOptions = {},
): ContentPart[] {
  const { baseline, actual, diff } = source;
  if (baseline.width !== actual.width || baseline.height !== actual.height) {
    throw new RangeError(
      `Baseline ${baseline.width}x${baseline.height} and actual ${actual.width}x${actual.height} differ in size`,
    );
  }
  if (diff !== null && (diff.width !== actual.width || diff.height !== actual.height)) {
    throw new RangeError(
      `Diff ${diff.width}x${diff.height} and actual ${actual.width}x${actual.height} differ in size`,
    );
  }
  const { image: baselineCrop, rect: used } = cropWithPadding(baseline, rect, options.padding ?? 16);
  const maxSide = options.maxSide ?? 1024;
  const parts: ContentPart[] = [
    { type: "image", label: `${label} — baseline`, png: encodePng(fitWithin(baselineCrop, maxSide)) },
    {
      type: "image",
      label: `${label} — actual`,
      png: encodePng(fitWithin(cropImage(actual, used), maxSide)),
    },
  ];
  if (diff !== null) {
    parts.push({
      type: "image",
      label: `${label} — diff (${DIFF_LEGEND})`,
      optional: true,
      png: encodePng(fitWithin(cropImage(diff, used), maxSide)),
    });
  }
  return parts;
}

/**
 * Identity of one area for caches and recorded answers: the pixels of `rect` (clipped to the image) in both images,
 * without the context that cropEvidence adds around them.
 */
export function areaKey(source: Pick<EvidenceSource, "baseline" | "actual">, rect: Rect): string {
  const { image, rect: used } = cropWithPadding(source.baseline, rect, 0);
  return hashParts([`${used.width}x${used.height}`, image.data, cropImage(source.actual, used).data]);
}

/**
 * Downscaled side-by-side overview of both full screenshots (sizes may differ):
 * `fitWithin(composeHorizontal([baseline, actual], 8), maxSide)` encoded as PNG.
 * Returns `{ type: "image", label: OVERVIEW_LABEL, png }`.
 */
export function overviewEvidence(baseline: RgbaImage, actual: RgbaImage, maxSide = 1024): ContentPart {
  const composed = composeHorizontal([baseline, actual], 8);
  return { type: "image", label: OVERVIEW_LABEL, png: encodePng(fitWithin(composed, maxSide)) };
}

/** PNG bytes of every image part, in order (used as input of cache keys). */
export function evidenceImages(parts: readonly ContentPart[]): Uint8Array[] {
  const images: Uint8Array[] = [];
  for (const part of parts) {
    if (part.type === "image") {
      images.push(part.png);
    }
  }
  return images;
}
