// Image downscaling for AI evidence and previews.
import type { RgbaImage } from "./types";

/**
 * Returns an image whose longest side is at most `maxSide`, keeping the aspect ratio.
 * - When `max(width, height) <= maxSide` the input image itself is returned (no copy).
 * - Otherwise `scale = maxSide / max(width, height)`; new width = `max(1, Math.round(width × scale))`, new height
 *   likewise.
 * - Box filter: output pixel (ox, oy) averages the source block x ∈ [x0, x1), y ∈ [y0, y1) where
 *   `x0 = Math.floor(ox × width / newWidth)` and `x1 = Math.max(x0 + 1, Math.floor((ox + 1) × width / newWidth))`
 *   (same for y with the heights). Every channel, alpha included, is `Math.round(sum / count)`.
 * The input is never modified.
 * @throws {RangeError} when maxSide is not a positive integer.
 */
export function fitWithin(image: RgbaImage, maxSide: number): RgbaImage {
  if (!Number.isInteger(maxSide) || maxSide <= 0) {
    throw new RangeError(`maxSide must be a positive integer, got ${maxSide}`);
  }
  const { width: w, height: h, data } = image;
  if (Math.max(w, h) <= maxSide) {
    return image;
  }
  const scale = maxSide / Math.max(w, h);
  const nw = Math.max(1, Math.round(w * scale));
  const nh = Math.max(1, Math.round(h * scale));
  // Horizontal source block [x0, x1) of every output column, computed once outside the row loop.
  const colStart = new Int32Array(nw);
  const colEnd = new Int32Array(nw);
  for (let ox = 0; ox < nw; ox++) {
    const x0 = Math.floor((ox * w) / nw);
    colStart[ox] = x0;
    colEnd[ox] = Math.max(x0 + 1, Math.floor(((ox + 1) * w) / nw));
  }
  const out = new Uint8Array(nw * nh * 4);
  for (let oy = 0; oy < nh; oy++) {
    const y0 = Math.floor((oy * h) / nh);
    const y1 = Math.max(y0 + 1, Math.floor(((oy + 1) * h) / nh));
    for (let ox = 0; ox < nw; ox++) {
      const x0 = colStart[ox] ?? 0;
      const x1 = colEnd[ox] ?? 0;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;
      for (let y = y0; y < y1; y++) {
        const row = y * w;
        for (let x = x0; x < x1; x++) {
          const i = (row + x) * 4;
          rSum += data[i] ?? 0;
          gSum += data[i + 1] ?? 0;
          bSum += data[i + 2] ?? 0;
          aSum += data[i + 3] ?? 0;
        }
      }
      const count = (y1 - y0) * (x1 - x0);
      const o = (oy * nw + ox) * 4;
      out[o] = Math.round(rSum / count);
      out[o + 1] = Math.round(gSum / count);
      out[o + 2] = Math.round(bSum / count);
      out[o + 3] = Math.round(aSum / count);
    }
  }
  return { width: nw, height: nh, data: out };
}
