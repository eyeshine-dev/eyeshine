// Image utilities on top of pngjs. Pure (no file system): bytes in, bytes out.
import { PNG } from "pngjs";
import type { Rect, RgbaImage } from "./types";

/**
 * Decodes PNG bytes into an 8-bit RGBA image (palette, grayscale and 16-bit inputs are converted).
 * @throws {TypeError} when the bytes are not a valid PNG.
 */
export function decodePng(bytes: Uint8Array): RgbaImage {
  let png: PNG;
  try {
    png = PNG.sync.read(Buffer.from(bytes));
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new TypeError(`Not a valid PNG image: ${reason}`);
  }
  return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
}

/** Encodes an RGBA image as PNG bytes (8-bit RGBA, no interlacing). */
export function encodePng(image: RgbaImage): Uint8Array {
  const png = new PNG({ width: image.width, height: image.height });
  png.data = Buffer.from(image.data);
  return new Uint8Array(PNG.sync.write(png));
}

/**
 * Creates an image filled with one colour.
 * @param fill RGBA channels 0..255, default opaque white `[255, 255, 255, 255]`.
 * @throws {RangeError} when width or height is not a positive integer.
 */
export function createImage(
  width: number,
  height: number,
  fill: readonly [number, number, number, number] = [255, 255, 255, 255],
): RgbaImage {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`Image size must be positive integers, got ${width}x${height}`);
  }
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = fill[0];
    data[i + 1] = fill[1];
    data[i + 2] = fill[2];
    data[i + 3] = fill[3];
  }
  return { width, height, data };
}

/**
 * Copies the pixels inside `rect` into a new image of size rect.width × rect.height.
 * @throws {RangeError} when the rect is not fully inside the image or has a non-positive size.
 */
export function cropImage(image: RgbaImage, rect: Rect): RgbaImage {
  const { x, y, width, height } = rect;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    x < 0 ||
    y < 0 ||
    x + width > image.width ||
    y + height > image.height
  ) {
    throw new RangeError(
      `Crop rect ${JSON.stringify(rect)} is not fully inside image ${image.width}x${image.height}`,
    );
  }
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const start = ((y + row) * image.width + x) * 4;
    data.set(image.data.subarray(start, start + width * 4), row * width * 4);
  }
  return { width, height, data };
}

/** True when both images have the same width and height. */
export function sameSize(a: RgbaImage, b: RgbaImage): boolean {
  return a.width === b.width && a.height === b.height;
}

/** Area of a rect (width × height). */
export function rectArea(rect: Rect): number {
  return rect.width * rect.height;
}

/** Intersection of two rects, or null when they do not overlap (touching edges do not overlap). */
export function intersectRects(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  if (width <= 0 || height <= 0) {
    return null;
  }
  return { x, y, width, height };
}

/** Smallest rect containing both rects. */
export function unionRects(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const right = Math.max(a.x + a.width, b.x + b.width);
  const bottom = Math.max(a.y + a.height, b.y + b.height);
  return { x, y, width: right - x, height: bottom - y };
}

/**
 * Clips a rect to an image of `width` × `height`. Returns null when nothing is left.
 * Works with negative coordinates and rects larger than the image.
 */
export function clampRect(rect: Rect, width: number, height: number): Rect | null {
  return intersectRects(rect, { x: 0, y: 0, width, height });
}

/**
 * Converts a rect from CSS pixels to image pixels (`factor` = device pixel ratio),
 * covering every partially touched pixel: x/y are floored, right/bottom edges are ceiled.
 * Input values may be fractional; output values are integers.
 */
export function scaleRect(rect: Rect, factor: number): Rect {
  const x = Math.floor(rect.x * factor);
  const y = Math.floor(rect.y * factor);
  const right = Math.ceil((rect.x + rect.width) * factor);
  const bottom = Math.ceil((rect.y + rect.height) * factor);
  return { x, y, width: right - x, height: bottom - y };
}
