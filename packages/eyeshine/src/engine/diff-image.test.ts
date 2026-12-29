import { describe, expect, it } from "vitest";
import { composeHorizontal, composeVertical, cropWithPadding, renderDiff } from "./diff-image";
import type { DiffMask, RgbaImage } from "./types";

function solid(width: number, height: number, rgba: [number, number, number, number]): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return { width, height, data };
}

const px = (img: RgbaImage, x: number, y: number) =>
  Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

describe("renderDiff", () => {
  const actual = solid(4, 1, [100, 150, 200, 255]);
  const mask: DiffMask = { width: 4, height: 1, data: new Uint8Array([0, 1, 2, 3]) };

  it("colours each pixel class", () => {
    const out = renderDiff(actual, mask);
    expect(out.width).toBe(4);
    expect(out.height).toBe(1);
    expect(px(out, 0, 0)).toEqual([227, 227, 227, 255]);
    expect(px(out, 1, 0)).toEqual([255, 0, 0, 255]);
    expect(px(out, 2, 0)).toEqual([255, 196, 0, 255]);
    expect(px(out, 3, 0)).toEqual([146, 178, 241, 255]);
  });

  it("uses the background opacity", () => {
    expect(px(renderDiff(actual, mask, { backgroundOpacity: 1 }), 0, 0)).toEqual([141, 141, 141, 255]);
    expect(px(renderDiff(actual, mask, { backgroundOpacity: 0 }), 0, 0)).toEqual([255, 255, 255, 255]);
  });

  it("does not modify the input", () => {
    const copy = Uint8Array.from(actual.data);
    renderDiff(actual, mask);
    expect(actual.data).toEqual(copy);
  });

  it("rejects mismatched sizes", () => {
    expect(() => renderDiff(actual, { width: 2, height: 2, data: new Uint8Array(4) })).toThrow(RangeError);
  });
});

describe("composeHorizontal", () => {
  it("places images side by side on white", () => {
    const red = solid(2, 1, [255, 0, 0, 255]);
    const blue = solid(1, 2, [0, 0, 255, 255]);
    const out = composeHorizontal([red, blue], 1);
    expect([out.width, out.height]).toEqual([4, 2]);
    expect(px(out, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(px(out, 1, 0)).toEqual([255, 0, 0, 255]);
    expect(px(out, 2, 0)).toEqual([255, 255, 255, 255]);
    expect(px(out, 3, 0)).toEqual([0, 0, 255, 255]);
    expect(px(out, 3, 1)).toEqual([0, 0, 255, 255]);
    expect(px(out, 0, 1)).toEqual([255, 255, 255, 255]);
  });

  it("uses a default gap of 8", () => {
    const out = composeHorizontal([solid(2, 2, [0, 0, 0, 255]), solid(3, 2, [0, 0, 0, 255])]);
    expect(out.width).toBe(13);
  });

  it("validates arguments", () => {
    expect(() => composeHorizontal([])).toThrow(RangeError);
    expect(() => composeHorizontal([solid(1, 1, [0, 0, 0, 255])], -1)).toThrow(RangeError);
  });
});

describe("cropWithPadding", () => {
  const img: RgbaImage = (() => {
    const data = new Uint8Array(10 * 10 * 4);
    for (let i = 0; i < 100; i++) data.set([i, 0, 0, 255], i * 4);
    return { width: 10, height: 10, data };
  })();

  it("grows the rect by the padding", () => {
    const out = cropWithPadding(img, { x: 4, y: 4, width: 2, height: 2 }, 2);
    expect(out.rect).toEqual({ x: 2, y: 2, width: 6, height: 6 });
    expect([out.image.width, out.image.height]).toEqual([6, 6]);
    expect(px(out.image, 0, 0)).toEqual([22, 0, 0, 255]);
  });

  it("clips to the image", () => {
    expect(cropWithPadding(img, { x: 0, y: 0, width: 2, height: 2 }, 3).rect).toEqual({
      x: 0,
      y: 0,
      width: 5,
      height: 5,
    });
    expect(cropWithPadding(img, { x: 8, y: 9, width: 5, height: 5 }, 1).rect).toEqual({
      x: 7,
      y: 8,
      width: 3,
      height: 2,
    });
  });

  it("validates arguments", () => {
    expect(() => cropWithPadding(img, { x: 50, y: 50, width: 2, height: 2 }, 1)).toThrow(RangeError);
    expect(() => cropWithPadding(img, { x: 1, y: 1, width: 2, height: 2 }, -1)).toThrow(RangeError);
  });
});

describe("composeVertical", () => {
  it("stacks images on a white canvas", () => {
    const out = composeVertical([solid(2, 1, [255, 0, 0, 255]), solid(1, 1, [0, 0, 255, 255])], 1);
    expect([out.width, out.height]).toEqual([2, 3]);
    const pixel = (x: number, y: number) =>
      Array.from(out.data.subarray((y * 2 + x) * 4, (y * 2 + x) * 4 + 4));
    expect(pixel(1, 0)).toEqual([255, 0, 0, 255]);
    expect(pixel(0, 1)).toEqual([255, 255, 255, 255]);
    expect(pixel(0, 2)).toEqual([0, 0, 255, 255]);
    expect(pixel(1, 2)).toEqual([255, 255, 255, 255]);
  });

  it("uses another background when asked", () => {
    const black = solid(1, 1, [0, 0, 0, 255]);
    expect(px(composeVertical([black, black], 1, [9, 8, 7]), 0, 1)).toEqual([9, 8, 7, 255]);
    expect(px(composeHorizontal([black, black], 1, [9, 8, 7]), 1, 0)).toEqual([9, 8, 7, 255]);
  });

  it("rejects nothing to stack and invalid gaps", () => {
    expect(() => composeVertical([])).toThrow(RangeError);
    expect(() => composeVertical([solid(1, 1, [0, 0, 0, 255])], -1)).toThrow(RangeError);
  });
});
