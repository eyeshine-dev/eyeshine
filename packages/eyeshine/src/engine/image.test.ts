import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import {
  clampRect,
  createImage,
  cropImage,
  decodePng,
  encodePng,
  intersectRects,
  rectArea,
  sameSize,
  scaleRect,
  unionRects,
} from "./image";
import type { RgbaImage } from "./types";

/** Image whose pixel (x, y) is [x, y, x + y, 255]. */
function coordImage(width: number, height: number): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = x;
      data[i + 1] = y;
      data[i + 2] = x + y;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

describe("createImage", () => {
  it("creates an opaque white image by default", () => {
    const img = createImage(2, 3);
    expect(img.width).toBe(2);
    expect(img.height).toBe(3);
    expect(img.data).toBeInstanceOf(Uint8Array);
    expect(img.data.length).toBe(24);
    expect(Array.from(img.data).every((v) => v === 255)).toBe(true);
  });

  it("fills with the given colour", () => {
    const img = createImage(2, 1, [10, 20, 30, 40]);
    expect(Array.from(img.data)).toEqual([10, 20, 30, 40, 10, 20, 30, 40]);
  });

  it.each([
    [0, 1],
    [1, 0],
    [-1, 2],
    [1.5, 2],
  ])("rejects size %s x %s", (w, h) => {
    expect(() => createImage(w, h)).toThrow(RangeError);
  });
});

describe("encodePng / decodePng", () => {
  it("round-trips pixels exactly", () => {
    const img = coordImage(3, 2);
    const bytes = encodePng(img);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(bytes.slice(0, 4))).toEqual([137, 80, 78, 71]);
    const back = decodePng(bytes);
    expect(back.width).toBe(3);
    expect(back.height).toBe(2);
    expect(back.data).toBeInstanceOf(Uint8Array);
    expect(Array.from(back.data)).toEqual(Array.from(img.data));
  });

  it("decodes grayscale PNGs into RGBA", () => {
    const png = new PNG({ width: 2, height: 1 });
    png.data = Buffer.from([0, 0, 0, 255, 200, 200, 200, 255]);
    const bytes = PNG.sync.write(png, { colorType: 0 });
    const img = decodePng(new Uint8Array(bytes));
    expect(Array.from(img.data)).toEqual([0, 0, 0, 255, 200, 200, 200, 255]);
  });

  it("throws TypeError for invalid bytes", () => {
    expect(() => decodePng(new Uint8Array([1, 2, 3, 4, 5]))).toThrow(TypeError);
  });
});

describe("cropImage", () => {
  it("copies the pixels inside the rect", () => {
    const crop = cropImage(coordImage(4, 3), { x: 1, y: 1, width: 2, height: 2 });
    expect(crop.width).toBe(2);
    expect(crop.height).toBe(2);
    expect(Array.from(crop.data)).toEqual([1, 1, 2, 255, 2, 1, 3, 255, 1, 2, 3, 255, 2, 2, 4, 255]);
  });

  it("returns an independent copy", () => {
    const img = coordImage(2, 2);
    const crop = cropImage(img, { x: 0, y: 0, width: 2, height: 2 });
    crop.data[0] = 99;
    expect(img.data[0]).toBe(0);
  });

  it.each([
    { x: 3, y: 0, width: 2, height: 1 },
    { x: -1, y: 0, width: 1, height: 1 },
    { x: 0, y: 2, width: 1, height: 2 },
    { x: 0, y: 0, width: 0, height: 1 },
  ])("rejects rect %j", (rect) => {
    expect(() => cropImage(coordImage(4, 3), rect)).toThrow(RangeError);
  });
});

describe("rect helpers", () => {
  it("sameSize", () => {
    expect(sameSize(createImage(2, 2), createImage(2, 2))).toBe(true);
    expect(sameSize(createImage(2, 2), createImage(2, 3))).toBe(false);
  });

  it("rectArea", () => {
    expect(rectArea({ x: 5, y: 5, width: 3, height: 4 })).toBe(12);
  });

  it("intersectRects", () => {
    expect(
      intersectRects({ x: 0, y: 0, width: 10, height: 10 }, { x: 5, y: 5, width: 10, height: 10 }),
    ).toEqual({
      x: 5,
      y: 5,
      width: 5,
      height: 5,
    });
    expect(
      intersectRects({ x: 0, y: 0, width: 10, height: 10 }, { x: 2, y: 3, width: 2, height: 2 }),
    ).toEqual({
      x: 2,
      y: 3,
      width: 2,
      height: 2,
    });
    expect(
      intersectRects({ x: 0, y: 0, width: 5, height: 5 }, { x: 5, y: 0, width: 5, height: 5 }),
    ).toBeNull();
    expect(
      intersectRects({ x: 0, y: 0, width: 5, height: 5 }, { x: 20, y: 20, width: 5, height: 5 }),
    ).toBeNull();
  });

  it("unionRects", () => {
    expect(unionRects({ x: 0, y: 0, width: 2, height: 2 }, { x: 5, y: 3, width: 1, height: 4 })).toEqual({
      x: 0,
      y: 0,
      width: 6,
      height: 7,
    });
  });

  it("clampRect", () => {
    expect(clampRect({ x: -5, y: -5, width: 10, height: 10 }, 8, 8)).toEqual({
      x: 0,
      y: 0,
      width: 5,
      height: 5,
    });
    expect(clampRect({ x: 6, y: 6, width: 10, height: 10 }, 8, 8)).toEqual({
      x: 6,
      y: 6,
      width: 2,
      height: 2,
    });
    expect(clampRect({ x: -2, y: -2, width: 20, height: 20 }, 8, 8)).toEqual({
      x: 0,
      y: 0,
      width: 8,
      height: 8,
    });
    expect(clampRect({ x: 8, y: 0, width: 2, height: 2 }, 8, 8)).toBeNull();
    expect(clampRect({ x: -10, y: 0, width: 5, height: 5 }, 8, 8)).toBeNull();
  });

  it("scaleRect covers every touched pixel", () => {
    expect(scaleRect({ x: 10.5, y: 3.2, width: 20.2, height: 5 }, 2)).toEqual({
      x: 21,
      y: 6,
      width: 41,
      height: 11,
    });
    expect(scaleRect({ x: 1, y: 1, width: 1, height: 1 }, 1.5)).toEqual({ x: 1, y: 1, width: 2, height: 2 });
    expect(scaleRect({ x: 4, y: 7, width: 10, height: 3 }, 1)).toEqual({ x: 4, y: 7, width: 10, height: 3 });
  });
});
