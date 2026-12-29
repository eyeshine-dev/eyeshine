import { describe, expect, it } from "vitest";
import {
  coverageOf,
  coveredArea,
  HANDLES,
  imageToCss,
  MIN_SIZE,
  moveRect,
  percentStyle,
  pointerToCss,
  reachOf,
  rectFromDrag,
  resizeRect,
} from "./regions-geometry";

const bounds = { width: 1280, height: 800 };

describe("imageToCss", () => {
  it("returns the CSS rect that contains the image rect", () => {
    expect(imageToCss({ x: 10, y: 20, width: 30, height: 40 }, 1)).toEqual({
      x: 10,
      y: 20,
      width: 30,
      height: 40,
    });
    expect(imageToCss({ x: 11, y: 21, width: 30, height: 40 }, 2)).toEqual({
      x: 5,
      y: 10,
      width: 16,
      height: 21,
    });
    expect(imageToCss({ x: 0, y: 0, width: 1, height: 1 }, 3)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });
});

describe("rectFromDrag", () => {
  it("normalises the direction, rounds and clamps", () => {
    expect(rectFromDrag({ x: 100.4, y: 50.6 }, { x: 20.2, y: 10 }, bounds)).toEqual({
      x: 20,
      y: 10,
      width: 80,
      height: 41,
    });
    expect(rectFromDrag({ x: -30, y: 700 }, { x: 50, y: 900 }, bounds)).toEqual({
      x: 0,
      y: 700,
      width: 50,
      height: 100,
    });
  });

  it("ignores clicks and drags that leave less than MIN_SIZE", () => {
    expect(MIN_SIZE).toBe(4);
    expect(rectFromDrag({ x: 10, y: 10 }, { x: 12, y: 40 }, bounds)).toBeNull();
    expect(rectFromDrag({ x: 10, y: 10 }, { x: 14, y: 14 }, bounds)).toEqual({
      x: 10,
      y: 10,
      width: 4,
      height: 4,
    });
    expect(rectFromDrag({ x: 1300, y: 10 }, { x: 1400, y: 90 }, bounds)).toBeNull();
  });
});

describe("moveRect", () => {
  it("moves by a rounded offset and stays inside the image", () => {
    const rect = { x: 100, y: 100, width: 200, height: 50 };
    expect(moveRect(rect, 10.6, -20.2, bounds)).toEqual({ x: 111, y: 80, width: 200, height: 50 });
    expect(moveRect(rect, -500, 2000, bounds)).toEqual({ x: 0, y: 750, width: 200, height: 50 });
    expect(moveRect(rect, 5000, -5000, bounds)).toEqual({ x: 1080, y: 0, width: 200, height: 50 });
    expect(rect).toEqual({ x: 100, y: 100, width: 200, height: 50 });
  });
});

describe("resizeRect", () => {
  const rect = { x: 100, y: 100, width: 200, height: 100 };

  it("moves the edges named by the handle", () => {
    expect(resizeRect(rect, "e", 50.4, 999, bounds)).toEqual({ x: 100, y: 100, width: 250, height: 100 });
    expect(resizeRect(rect, "n", 999, -30, bounds)).toEqual({ x: 100, y: 70, width: 200, height: 130 });
    expect(resizeRect(rect, "nw", 20, 20, bounds)).toEqual({ x: 120, y: 120, width: 180, height: 80 });
    expect(resizeRect(rect, "se", -50, 25, bounds)).toEqual({ x: 100, y: 100, width: 150, height: 125 });
    expect(resizeRect(rect, "sw", -10, -10, bounds)).toEqual({ x: 90, y: 100, width: 210, height: 90 });
    expect(resizeRect(rect, "ne", 10, 10, bounds)).toEqual({ x: 100, y: 110, width: 210, height: 90 });
  });

  it("never crosses the opposite edge nor leaves the image", () => {
    expect(resizeRect(rect, "w", 500, 0, bounds)).toEqual({ x: 296, y: 100, width: 4, height: 100 });
    expect(resizeRect(rect, "s", 0, -500, bounds)).toEqual({ x: 100, y: 100, width: 200, height: 4 });
    expect(resizeRect(rect, "nw", -500, -500, bounds)).toEqual({ x: 0, y: 0, width: 300, height: 200 });
    expect(resizeRect(rect, "se", 5000, 5000, bounds)).toEqual({ x: 100, y: 100, width: 1180, height: 700 });
  });

  it("lists the handles clockwise from the top-left corner", () => {
    expect(HANDLES).toEqual(["nw", "n", "ne", "e", "se", "s", "sw", "w"]);
  });
});

describe("coveredArea", () => {
  const target = { x: 0, y: 0, width: 100, height: 100 };

  it("counts overlaps once and ignores what is outside the target", () => {
    expect(coveredArea(target, [])).toBe(0);
    expect(coveredArea(target, [{ x: -50, y: -50, width: 300, height: 300 }])).toBe(10_000);
    expect(
      coveredArea(target, [
        { x: 0, y: 0, width: 60, height: 100 },
        { x: 40, y: 0, width: 60, height: 100 },
      ]),
    ).toBe(10_000);
    expect(
      coveredArea(target, [
        { x: 0, y: 0, width: 50, height: 50 },
        { x: 25, y: 25, width: 50, height: 50 },
      ]),
    ).toBe(4375);
    expect(coveredArea(target, [{ x: 200, y: 0, width: 10, height: 10 }])).toBe(0);
    expect(coveredArea(target, [{ x: 100, y: 0, width: 10, height: 10 }])).toBe(0);
  });
});

describe("coverageOf", () => {
  it("classifies every changed area", () => {
    const clusters = [
      { x: 20, y: 20, width: 20, height: 20 },
      { x: 200, y: 200, width: 40, height: 40 },
      { x: 600, y: 600, width: 10, height: 10 },
    ];
    const regions = [
      { x: 0, y: 0, width: 30, height: 30 },
      { x: 90, y: 90, width: 20, height: 40 },
    ];
    expect(coverageOf(clusters, regions, 2)).toEqual(["covered", "partial", "uncovered"]);
    expect(coverageOf([], regions, 1)).toEqual([]);
  });
});

describe("percentStyle", () => {
  it("places the rect in percent of the image", () => {
    expect(percentStyle({ x: 128, y: 200, width: 640, height: 100 }, bounds)).toBe(
      "left:10%;top:25%;width:50%;height:12.5%",
    );
    expect(percentStyle({ x: 1, y: 0, width: 3, height: 800 }, { width: 3, height: 800 })).toBe(
      "left:33.3333%;top:0%;width:100%;height:100%",
    );
  });
});

describe("pointerToCss", () => {
  it("maps screen coordinates to image CSS pixels", () => {
    const box = { left: 100, top: 50, width: 640, height: 400 };
    expect(pointerToCss(420, 250, box, bounds)).toEqual({ x: 640, y: 400 });
    expect(pointerToCss(90, 50, box, bounds)).toEqual({ x: -20, y: 0 });
  });
});

describe("reachOf", () => {
  const rect = { x: 100, y: 100, width: 50, height: 20 };

  it("grows displacement regions by their maximum shift, and every region by its padding", () => {
    expect(reachOf({ type: "ignore", rect }, bounds)).toEqual(rect);
    expect(reachOf({ type: "ignore", rect, padding: 5 }, bounds)).toEqual({
      x: 95,
      y: 95,
      width: 60,
      height: 30,
    });
    expect(reachOf({ type: "displacement", rect, maxShift: 10 }, bounds)).toEqual({
      x: 90,
      y: 90,
      width: 70,
      height: 40,
    });
    expect(reachOf({ type: "displacement", rect, maxShift: 10, padding: 5 }, bounds)?.x).toBe(85);
  });

  it("stays inside the capture and ignores numbers being typed", () => {
    const corner = { x: 1240, y: 790, width: 40, height: 10 };
    expect(reachOf({ type: "displacement", rect: corner, maxShift: 30 }, bounds)).toEqual({
      x: 1210,
      y: 760,
      width: 70,
      height: 40,
    });
    expect(reachOf({ type: "displacement", rect, maxShift: Number.NaN }, bounds)).toEqual(rect);
  });

  it("is null for selector rules", () => {
    expect(reachOf({ type: "ignore", selector: ".ad" }, bounds)).toBeNull();
  });
});
