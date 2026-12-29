// Groups changed pixels of a diff mask into clusters (bounding boxes).

import type { Cluster, DiffMask } from "./types";
import { PixelClass } from "./types";

export interface FindClustersOptions {
  /** Pixel classes considered "changed". Default `[PixelClass.DIFF]` (i.e. `[1]`). */
  classes?: readonly PixelClass[];
  /**
   * Maximum number of unchanged pixels allowed between two changed pixels of the same cluster,
   * measured with the Chebyshev distance: pixels whose distance is <= mergeDistance + 1 are linked.
   * 0 means plain 8-connectivity. Default 8.
   */
  mergeDistance?: number;
  /** Clusters with fewer changed pixels are dropped. Default 1. */
  minPixels?: number;
  /** Maximum number of clusters returned (the biggest ones). Default 50. */
  maxClusters?: number;
}

/**
 * Finds clusters of changed pixels.
 *
 * Result order: `pixelCount` descending, then `rect.y` ascending, then `rect.x` ascending.
 * Each cluster rect is the bounding box of its changed pixels only (never of the gap pixels).
 *
 * @throws {RangeError} when `mask.data.length !== mask.width * mask.height` or options are negative.
 */
export function findClusters(mask: DiffMask, options: FindClustersOptions = {}): Cluster[] {
  const { width, height, data } = mask;
  if (data.length !== width * height) {
    throw new RangeError(`mask data length ${data.length} does not match width * height (${width * height})`);
  }
  const mergeDistance = options.mergeDistance ?? 8;
  const minPixels = options.minPixels ?? 1;
  const maxClusters = options.maxClusters ?? 50;
  if (mergeDistance < 0) {
    throw new RangeError(`mergeDistance must be >= 0, got ${mergeDistance}`);
  }
  if (minPixels < 0) {
    throw new RangeError(`minPixels must be >= 0, got ${minPixels}`);
  }
  if (maxClusters < 0) {
    throw new RangeError(`maxClusters must be >= 0, got ${maxClusters}`);
  }
  const classes = options.classes ?? [PixelClass.DIFF];

  const total = width * height;

  // Lookup: 1 when a mask byte belongs to one of the requested classes, else 0.
  const wanted = new Uint8Array(256);
  for (const cls of classes) {
    wanted[cls] = 1;
  }

  // "on" mask: 1 for every changed pixel of the requested classes.
  const on = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    on[i] = wanted[data[i] ?? 0] ?? 0;
  }

  // D is the Chebyshev link distance: two changed pixels belong to the same cluster when
  // max(|dx|, |dy|) <= D. Dilating every changed pixel into a D x D square (extents a to the
  // left/top, b to the right/bottom) makes 8-connectivity of the dilated mask reproduce exactly
  // that linking rule, including transitive chains. When D === 1 there is no dilation.
  const D = mergeDistance + 1;
  let dilated = on;
  if (D > 1) {
    const a = Math.floor((D - 1) / 2);
    const b = D - 1 - a;

    // Horizontal pass: h(x, y) = any on-pixel in row y at columns [x - b, x + a].
    const h = new Uint8Array(total);
    for (let y = 0; y < height; y++) {
      const row = y * width;
      let sum = 0;
      const hi = Math.min(width - 1, a);
      for (let x = 0; x <= hi; x++) {
        sum += on[row + x] ?? 0;
      }
      for (let x = 0; x < width; x++) {
        h[row + x] = sum > 0 ? 1 : 0;
        const out = x - b;
        const inn = x + a + 1;
        if (out >= 0) {
          sum -= on[row + out] ?? 0;
        }
        if (inn < width) {
          sum += on[row + inn] ?? 0;
        }
      }
    }

    // Vertical pass: dilated(x, y) = any h(x, py) for py in [y - b, y + a].
    dilated = new Uint8Array(total);
    const colCount = new Int32Array(width);
    const yHi = Math.min(height - 1, a);
    for (let y = 0; y <= yHi; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        colCount[x] = (colCount[x] ?? 0) + (h[row + x] ?? 0);
      }
    }
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        dilated[row + x] = (colCount[x] ?? 0) > 0 ? 1 : 0;
      }
      const out = y - b;
      const inn = y + a + 1;
      if (out >= 0) {
        const outRow = out * width;
        for (let x = 0; x < width; x++) {
          colCount[x] = (colCount[x] ?? 0) - (h[outRow + x] ?? 0);
        }
      }
      if (inn < height) {
        const inRow = inn * width;
        for (let x = 0; x < width; x++) {
          colCount[x] = (colCount[x] ?? 0) + (h[inRow + x] ?? 0);
        }
      }
    }
  }

  // Label the 8-connected components of the dilated mask with an iterative flood fill.
  const labels = new Int32Array(total);
  const queue = new Int32Array(total);
  let nextLabel = 0;
  for (let start = 0; start < total; start++) {
    if ((dilated[start] ?? 0) === 0 || (labels[start] ?? 0) !== 0) {
      continue;
    }
    nextLabel++;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    labels[start] = nextLabel;
    while (head < tail) {
      const p = queue[head++] ?? 0;
      const py = (p / width) | 0;
      const px = p - py * width;
      const y0 = py > 0 ? py - 1 : 0;
      const y1 = py < height - 1 ? py + 1 : height - 1;
      const x0 = px > 0 ? px - 1 : 0;
      const x1 = px < width - 1 ? px + 1 : width - 1;
      for (let ny = y0; ny <= y1; ny++) {
        const nrow = ny * width;
        for (let nx = x0; nx <= x1; nx++) {
          const q = nrow + nx;
          if ((dilated[q] ?? 0) !== 0 && (labels[q] ?? 0) === 0) {
            labels[q] = nextLabel;
            queue[tail++] = q;
          }
        }
      }
    }
  }

  // Bounding box and pixel count of the ORIGINAL changed pixels, per label.
  // Arrays are pre-filled with sentinels so the `??` fallbacks below are only for the type
  // checker (noUncheckedIndexedAccess); at runtime the slots are always initialized.
  const minX = new Int32Array(nextLabel).fill(width);
  const minY = new Int32Array(nextLabel).fill(height);
  const maxX = new Int32Array(nextLabel).fill(-1);
  const maxY = new Int32Array(nextLabel).fill(-1);
  const count = new Int32Array(nextLabel);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      if ((on[i] ?? 0) === 0) {
        continue;
      }
      const label = labels[i] ?? 0;
      if (label === 0) {
        continue;
      }
      const li = label - 1;
      if (x < (minX[li] ?? width)) {
        minX[li] = x;
      }
      if (x > (maxX[li] ?? -1)) {
        maxX[li] = x;
      }
      if (y < (minY[li] ?? height)) {
        minY[li] = y;
      }
      if (y > (maxY[li] ?? -1)) {
        maxY[li] = y;
      }
      count[li] = (count[li] ?? 0) + 1;
    }
  }

  const clusters: Cluster[] = [];
  for (let li = 0; li < nextLabel; li++) {
    const pixelCount = count[li] ?? 0;
    if (pixelCount < minPixels) {
      continue;
    }
    const x0 = minX[li] ?? width;
    const y0 = minY[li] ?? height;
    clusters.push({
      rect: { x: x0, y: y0, width: (maxX[li] ?? -1) - x0 + 1, height: (maxY[li] ?? -1) - y0 + 1 },
      pixelCount,
    });
  }

  clusters.sort((c1, c2) => {
    if (c2.pixelCount !== c1.pixelCount) {
      return c2.pixelCount - c1.pixelCount;
    }
    if (c1.rect.y !== c2.rect.y) {
      return c1.rect.y - c2.rect.y;
    }
    return c1.rect.x - c2.rect.x;
  });

  return clusters.slice(0, maxClusters);
}
