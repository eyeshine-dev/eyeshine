// Visual helpers: diff overlays, side-by-side composites and padded crops (reports and AI evidence).
import { clampRect, cropImage } from "./image";
import type { DiffMask, Rect, RgbaImage } from "./types";

export interface RenderDiffOptions {
  /** Opacity (0..1) of the dimmed grayscale `actual` image under the overlay. Default 0.25. */
  backgroundOpacity?: number;
}

/**
 * Renders a diff visualisation the size of the mask.
 * - Background (SAME pixels): luma = Math.round(0.299 r + 0.587 g + 0.114 b) of the `actual` pixel, blended with
 *   white: v = Math.round(255 - (255 - luma) * backgroundOpacity) → (v, v, v, 255).
 * - DIFF (1) → (255, 0, 0, 255).
 * - ANTIALIAS (2) → (255, 196, 0, 255).
 * - MASKED (3) → the background colour blended 50 % with (64, 128, 255): each channel
 *   Math.round((v + tint) / 2), alpha 255.
 * @throws {RangeError} when the mask and the image sizes differ.
 */
export function renderDiff(actual: RgbaImage, mask: DiffMask, options: RenderDiffOptions = {}): RgbaImage {
  if (actual.width !== mask.width || actual.height !== mask.height) {
    throw new RangeError(
      `Mask size ${mask.width}x${mask.height} does not match image size ${actual.width}x${actual.height}`,
    );
  }
  const opacity = options.backgroundOpacity ?? 0.25;
  const { width, height } = mask;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const r = actual.data[i * 4] ?? 0;
    const g = actual.data[i * 4 + 1] ?? 0;
    const b = actual.data[i * 4 + 2] ?? 0;
    const luma = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    const v = Math.round(255 - (255 - luma) * opacity);
    let outR: number;
    let outG: number;
    let outB: number;
    switch (mask.data[i] ?? 0) {
      case 1:
        outR = 255;
        outG = 0;
        outB = 0;
        break;
      case 2:
        outR = 255;
        outG = 196;
        outB = 0;
        break;
      case 3:
        outR = Math.round((v + 64) / 2);
        outG = Math.round((v + 128) / 2);
        outB = Math.round((v + 255) / 2);
        break;
      default:
        outR = v;
        outG = v;
        outB = v;
    }
    data[i * 4] = outR;
    data[i * 4 + 1] = outG;
    data[i * 4 + 2] = outB;
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

type Rgb = readonly [red: number, green: number, blue: number];
const WHITE: Rgb = [255, 255, 255];

/** Pixels of an opaque canvas of one colour. */
function filled(width: number, height: number, [red, green, blue]: Rgb): Uint8Array {
  const data = new Uint8Array(width * height * 4).fill(255);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = red;
    data[i + 1] = green;
    data[i + 2] = blue;
  }
  return data;
}

/**
 * Places images left to right, top-aligned, separated by `gap` pixels, on an opaque canvas (white by default).
 * Width = sum of widths + gap × (count − 1); height = the largest height.
 * @throws {RangeError} when `images` is empty or `gap` is negative or not an integer.
 */
export function composeHorizontal(images: readonly RgbaImage[], gap = 8, background: Rgb = WHITE): RgbaImage {
  if (images.length === 0) {
    throw new RangeError("composeHorizontal requires at least one image");
  }
  if (!Number.isInteger(gap) || gap < 0) {
    throw new RangeError(`Gap must be a non-negative integer, got ${gap}`);
  }
  let totalWidth = gap * (images.length - 1);
  let height = 0;
  for (const image of images) {
    totalWidth += image.width;
    height = Math.max(height, image.height);
  }
  const data = filled(totalWidth, height, background);
  let x = 0;
  for (const image of images) {
    for (let row = 0; row < image.height; row++) {
      const start = row * image.width * 4;
      const target = (row * totalWidth + x) * 4;
      data.set(image.data.subarray(start, start + image.width * 4), target);
    }
    x += image.width + gap;
  }
  return { width: totalWidth, height, data };
}

/**
 * Places images top to bottom, left-aligned, separated by `gap` pixels, on an opaque canvas (white by default).
 * Width = the largest width; height = sum of heights + gap × (count − 1).
 * @throws {RangeError} when `images` is empty or `gap` is negative or not an integer.
 */
export function composeVertical(images: readonly RgbaImage[], gap = 8, background: Rgb = WHITE): RgbaImage {
  if (images.length === 0) {
    throw new RangeError("composeVertical requires at least one image");
  }
  if (!Number.isInteger(gap) || gap < 0) {
    throw new RangeError(`Gap must be a non-negative integer, got ${gap}`);
  }
  const width = Math.max(...images.map((image) => image.width));
  const height = images.reduce((sum, image) => sum + image.height, gap * (images.length - 1));
  const data = filled(width, height, background);
  let y = 0;
  for (const image of images) {
    for (let row = 0; row < image.height; row++) {
      const start = row * image.width * 4;
      data.set(image.data.subarray(start, start + image.width * 4), (y + row) * width * 4);
    }
    y += image.height + gap;
  }
  return { width, height, data };
}

/**
 * Crops `rect` grown by `padding` pixels on every side, clipped to the image.
 * @returns the cropped image and the rect that was actually used (image coordinates).
 * @throws {RangeError} when `padding` is negative or the rect does not overlap the image at all.
 */
export function cropWithPadding(
  image: RgbaImage,
  rect: Rect,
  padding: number,
): { image: RgbaImage; rect: Rect } {
  if (padding < 0) {
    throw new RangeError(`Padding must not be negative, got ${padding}`);
  }
  const grown: Rect = {
    x: rect.x - padding,
    y: rect.y - padding,
    width: rect.width + 2 * padding,
    height: rect.height + 2 * padding,
  };
  const clipped = clampRect(grown, image.width, image.height);
  if (clipped === null) {
    throw new RangeError(`Rect ${JSON.stringify(rect)} with padding ${padding} does not overlap the image`);
  }
  return { image: cropImage(image, clipped), rect: clipped };
}
