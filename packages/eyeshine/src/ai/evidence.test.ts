import { describe, expect, it } from "vitest";
import { createImage, decodePng } from "../engine/image";
import type { RgbaImage } from "../engine/types";
import {
  areaKey,
  cropEvidence,
  DIFF_LEGEND,
  evidenceImages,
  OVERVIEW_LABEL,
  overviewEvidence,
} from "./evidence";
import type { ContentPart } from "./types";

const px = (img: RgbaImage, x: number, y: number) =>
  Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

function withDot(img: RgbaImage, x: number, y: number, rgba: [number, number, number, number]): RgbaImage {
  img.data.set(rgba, (y * img.width + x) * 4);
  return img;
}

function imagePart(part: ContentPart | undefined): { label: string | undefined; image: RgbaImage } {
  if (part?.type !== "image") throw new Error("expected an image part");
  return { label: part.label, image: decodePng(part.png) };
}

const baseline = createImage(40, 30);
const actual = withDot(createImage(40, 30), 20, 15, [0, 0, 0, 255]);
const diff = withDot(createImage(40, 30, [230, 230, 230, 255]), 20, 15, [255, 0, 0, 255]);

describe("cropEvidence", () => {
  it("returns labelled baseline, actual and diff crops with padding", () => {
    const parts = cropEvidence(
      { baseline, actual, diff },
      { x: 18, y: 13, width: 4, height: 4 },
      'Region "clock"',
      {
        padding: 2,
      },
    );
    expect(parts).toHaveLength(3);
    const [b, a, d] = parts.map(imagePart);
    expect(b?.label).toBe('Region "clock" — baseline');
    expect(a?.label).toBe('Region "clock" — actual');
    expect(d?.label).toBe(`Region "clock" — diff (${DIFF_LEGEND})`);
    expect([a?.image.width, a?.image.height]).toEqual([8, 8]);
    expect(px(a!.image, 4, 4)).toEqual([0, 0, 0, 255]);
    expect(px(b!.image, 4, 4)).toEqual([255, 255, 255, 255]);
    expect(px(d!.image, 4, 4)).toEqual([255, 0, 0, 255]);
  });

  it("uses a default padding of 16, clipped to the image", () => {
    const [b] = cropEvidence(
      { baseline, actual, diff: null },
      { x: 0, y: 0, width: 4, height: 4 },
      "Area 1",
    ).map(imagePart);
    expect([b?.image.width, b?.image.height]).toEqual([20, 20]);
  });

  it("omits the diff when there is none and downscales big crops", () => {
    const parts = cropEvidence(
      { baseline, actual, diff: null },
      { x: 0, y: 0, width: 40, height: 30 },
      "Area 1",
      {
        padding: 0,
        maxSide: 20,
      },
    );
    expect(parts).toHaveLength(2);
    const [b, a] = parts.map(imagePart);
    expect([b?.image.width, b?.image.height]).toEqual([20, 15]);
    expect([a?.image.width, a?.image.height]).toEqual([20, 15]);
  });

  it("rejects mismatched sizes and rects outside the image", () => {
    expect(() =>
      cropEvidence(
        { baseline, actual: createImage(41, 30), diff: null },
        { x: 0, y: 0, width: 4, height: 4 },
        "A",
      ),
    ).toThrow(RangeError);
    expect(() =>
      cropEvidence({ baseline, actual, diff: createImage(10, 10) }, { x: 0, y: 0, width: 4, height: 4 }, "A"),
    ).toThrow(RangeError);
    expect(() =>
      cropEvidence({ baseline, actual, diff: null }, { x: 100, y: 100, width: 4, height: 4 }, "A", {
        padding: 0,
      }),
    ).toThrow(RangeError);
  });
});

describe("overviewEvidence", () => {
  it("composes both screenshots side by side and downscales them", () => {
    const part = imagePart(overviewEvidence(createImage(40, 30), createImage(50, 20), 49));
    expect(part.label).toBe(OVERVIEW_LABEL);
    expect([part.image.width, part.image.height]).toEqual([49, 15]);
  });

  it("keeps small overviews at native size", () => {
    const part = imagePart(overviewEvidence(createImage(10, 10), createImage(10, 10)));
    expect([part.image.width, part.image.height]).toEqual([28, 10]);
  });
});

describe("evidenceImages", () => {
  it("returns the PNG bytes of image parts in order", () => {
    const png1 = new Uint8Array([1]);
    const png2 = new Uint8Array([2]);
    expect(
      evidenceImages([
        { type: "text", text: "x" },
        { type: "image", png: png1, label: "a" },
        { type: "image", png: png2 },
      ]),
    ).toEqual([png1, png2]);
  });
});

describe("areaKey", () => {
  const rect = { x: 10, y: 10, width: 6, height: 4 };
  const paint = (x: number, y: number) => {
    const img = createImage(40, 30);
    img.data.set([0, 0, 0, 255], (y * 40 + x) * 4);
    return img;
  };

  it("depends on the pixels of the area and not on what surrounds it", () => {
    const baseline = createImage(40, 30);
    const key = areaKey({ baseline, actual: paint(12, 11) }, rect);
    const around = paint(12, 11);
    around.data.set([0, 0, 0, 255], (8 * 40 + 9) * 4);
    expect(areaKey({ baseline, actual: around }, rect)).toBe(key);
    expect(areaKey({ baseline, actual: paint(13, 11) }, rect)).not.toBe(key);
    expect(areaKey({ baseline: paint(10, 10), actual: paint(12, 11) }, rect)).not.toBe(key);
  });
});
