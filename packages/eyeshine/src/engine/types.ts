// Core data types for the pure comparison engine.
// The engine never touches the file system, the environment or the network:
// every function receives decoded images and plain options and returns plain data.

/** A decoded 8-bit RGBA image. `data.length === width * height * 4`, row-major, no padding. */
export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** Axis-aligned rectangle in image pixels. Integer coordinates; `width`/`height` > 0. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Classification of a single pixel in a {@link DiffMask}.
 * - 0 `SAME`: pixels are perceptually equal
 * - 1 `DIFF`: pixels differ
 * - 2 `ANTIALIAS`: pixels differ only by anti-aliasing
 * - 3 `MASKED`: pixel is covered by a region that was handled separately (ignored, tolerated, displaced…)
 */
export const PixelClass = {
  SAME: 0,
  DIFF: 1,
  ANTIALIAS: 2,
  MASKED: 3,
} as const;
export type PixelClass = (typeof PixelClass)[keyof typeof PixelClass];

/** One byte per pixel holding a {@link PixelClass}. `data.length === width * height`. */
export interface DiffMask {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** A group of nearby changed pixels. */
export interface Cluster {
  /** Bounding box of the changed pixels of the cluster (image pixels). */
  rect: Rect;
  /** Number of changed pixels inside the cluster. */
  pixelCount: number;
}

/** Offset applied to a region: positive `dx` = moved right, positive `dy` = moved down. */
export interface Shift {
  dx: number;
  dy: number;
}

export interface DisplacementResult {
  /** True when the best offset has `diffRatio <= maxDiffRatio`. */
  found: boolean;
  /** Best offset found (0,0 when nothing better than the original position exists). */
  shift: Shift;
  /** Differing pixels between the baseline region and the actual image at `shift`. */
  diffPixels: number;
  /** Pixels compared (the region, without what falls outside the image at `shift`). */
  comparedPixels: number;
  /** `diffPixels / comparedPixels`. */
  diffRatio: number;
}

export type RegionKind = "ignore" | "tolerance" | "displacement" | "ai";

/** A region already resolved to image pixels, ready for the engine. */
export interface EngineRegion {
  /** Position of the region in the user's region list (stable id for reports). */
  index: number;
  kind: RegionKind;
  rect: Rect;
  /** Allowed ratio of differing pixels inside the region (`tolerance` and `displacement`). */
  maxDiffRatio?: number;
  /** Maximum search radius in image pixels (`displacement`). */
  maxShift?: number;
  /**
   * `displacement`: true when `rect` was measured on the actual image (selector rules), so the content is there now.
   * Otherwise (a rect written or drawn by a person) it can be where the content was or where it is.
   */
  measured?: boolean;
  /** `displacement`: the element itself, when `rect` was grown around it (padding, shadow). Default `rect`. */
  core?: Rect;
}

export interface CompareOptions {
  /** Per-pixel perceptual threshold, 0..1 (lower = stricter). */
  threshold: number;
  /** Count anti-aliased pixels as differences. */
  includeAA: boolean;
  /** Allowed ratio of differing pixels outside regions, 0..1. */
  maxDiffRatio: number;
  /** Gap in pixels under which changed pixels are grouped into the same cluster. */
  clusterMergeDistance: number;
}

export interface RegionOutcome {
  index: number;
  kind: RegionKind;
  rect: Rect;
  diffPixels: number;
  totalPixels: number;
  diffRatio: number;
  /** Deterministic verdict. AI regions with differences are `passed: false, needsAi: true`. */
  passed: boolean;
  /** Displacement regions: how far the content moved, from the baseline to the actual image. */
  shift?: Shift;
  /** True for AI regions that contain differences and must be judged by the AI layer. */
  needsAi: boolean;
}

/**
 * - `identical`: no differing pixel at all
 * - `equivalent`: differences exist but every rule passes (tolerances, ignores, displacements)
 * - `needs-ai`: everything deterministic passes, but AI regions contain differences
 * - `different`: at least one deterministic rule fails
 * - `size-mismatch`: images have different dimensions (nothing else is computed)
 */
export type CompareStatus = "identical" | "equivalent" | "needs-ai" | "different" | "size-mismatch";

export interface CompareResult {
  status: CompareStatus;
  width: number;
  height: number;
  totalPixels: number;
  /** Differing pixels outside handled regions (anti-aliasing excluded unless `includeAA`). */
  diffPixels: number;
  /** Pixels classified as anti-aliasing. */
  aaPixels: number;
  /** `diffPixels / totalPixels`. */
  diffRatio: number;
  regions: RegionOutcome[];
  /** Clusters of remaining (unhandled) differences, biggest first. */
  clusters: Cluster[];
  /** Per-pixel classification; null for `size-mismatch`. */
  mask: DiffMask | null;
}
