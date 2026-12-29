// Pure geometry of the region editor (runs in the browser: type-only imports). Rects are in CSS pixels of the
// captured page (the unit of region files) unless the name says otherwise.
import type { CssRect, RegionRuleInput } from "../../core/schema/regions";
import type { Rect } from "../../engine/types";
import type { CoverageStatus } from "../types";

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Resize handles: edges (n, e, s, w) and corners. */
export type Handle = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";

/** Handles in drawing order (clockwise from the top-left corner). */
export const HANDLES: readonly Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

/** Smallest width and height of a drawn or resized region, in CSS pixels. */
export const MIN_SIZE = 4;

/**
 * Image rect (device pixels) → CSS rect that fully contains it: x0 = floor(x / dpr), y0 = floor(y / dpr),
 * width = ceil((x + width) / dpr) - x0, height = ceil((y + height) / dpr) - y0.
 */
export function imageToCss(rect: Rect, dpr: number): CssRect {
  const x0 = Math.floor(rect.x / dpr);
  const y0 = Math.floor(rect.y / dpr);
  const x1 = Math.ceil((rect.x + rect.width) / dpr);
  const y1 = Math.ceil((rect.y + rect.height) / dpr);
  return {
    x: x0,
    y: y0,
    width: x1 - x0,
    height: y1 - y0,
  };
}

/**
 * Rect of a drag between two points, in any direction. Each coordinate is rounded (Math.round) and clamped to the
 * bounds ([0, bounds.width] for x, [0, bounds.height] for y); left/top = the smaller, right/bottom = the larger.
 * Returns null when the width or the height is smaller than MIN_SIZE (a click, or a drag outside the image).
 */
export function rectFromDrag(a: Point, b: Point, bounds: Size): CssRect | null {
  const ax = Math.min(Math.max(Math.round(a.x), 0), bounds.width);
  const ay = Math.min(Math.max(Math.round(a.y), 0), bounds.height);
  const bx = Math.min(Math.max(Math.round(b.x), 0), bounds.width);
  const by = Math.min(Math.max(Math.round(b.y), 0), bounds.height);
  const left = Math.min(ax, bx);
  const right = Math.max(ax, bx);
  const top = Math.min(ay, by);
  const bottom = Math.max(ay, by);
  const width = right - left;
  const height = bottom - top;
  if (width < MIN_SIZE || height < MIN_SIZE) {
    return null;
  }
  return { x: left, y: top, width, height };
}

/**
 * Moves a rect by (dx, dy), both rounded first, keeping its size and keeping it inside the bounds:
 * x = clamp(rect.x + dx, 0, bounds.width - rect.width), same for y with the height. Returns a new rect.
 */
export function moveRect(rect: CssRect, dx: number, dy: number, bounds: Size): CssRect {
  const rdx = Math.round(dx);
  const rdy = Math.round(dy);
  const x = Math.min(Math.max(rect.x + rdx, 0), bounds.width - rect.width);
  const y = Math.min(Math.max(rect.y + rdy, 0), bounds.height - rect.height);
  return { x, y, width: rect.width, height: rect.height };
}

/**
 * Resizes a rect by dragging a handle by (dx, dy), both rounded first. With left = x, right = x + width, top = y,
 * bottom = y + height:
 * - handles containing "w": left = clamp(left + dx, 0, right - MIN_SIZE)
 * - handles containing "e": right = clamp(right + dx, left + MIN_SIZE, bounds.width)
 * - handles containing "n": top = clamp(top + dy, 0, bottom - MIN_SIZE)
 * - handles containing "s": bottom = clamp(bottom + dy, top + MIN_SIZE, bounds.height)
 * The other edges stay. Returns `{ x: left, y: top, width: right - left, height: bottom - top }`.
 */
export function resizeRect(rect: CssRect, handle: Handle, dx: number, dy: number, bounds: Size): CssRect {
  const rdx = Math.round(dx);
  const rdy = Math.round(dy);
  let left = rect.x;
  let right = rect.x + rect.width;
  let top = rect.y;
  let bottom = rect.y + rect.height;

  const originalLeft = left;
  const originalRight = right;
  const originalTop = top;
  const originalBottom = bottom;

  if (handle.includes("w")) {
    left = Math.min(Math.max(left + rdx, 0), originalRight - MIN_SIZE);
  }
  if (handle.includes("e")) {
    right = Math.min(Math.max(right + rdx, originalLeft + MIN_SIZE), bounds.width);
  }
  if (handle.includes("n")) {
    top = Math.min(Math.max(top + rdy, 0), originalBottom - MIN_SIZE);
  }
  if (handle.includes("s")) {
    bottom = Math.min(Math.max(bottom + rdy, originalTop + MIN_SIZE), bounds.height);
  }

  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  };
}

/**
 * Area of `target` covered by the union of `rects` (overlaps counted once), exact.
 * Algorithm: intersect each rect with the target (skip empty intersections); the distinct x edges of the
 * intersections, sorted, cut the target into vertical slabs; for each slab, take the y-intervals of the intersections
 * that span it, merge overlapping intervals, and add (total merged length × slab width).
 */
export function coveredArea(target: CssRect, rects: readonly CssRect[]): number {
  const tx0 = target.x;
  const ty0 = target.y;
  const tx1 = target.x + target.width;
  const ty1 = target.y + target.height;

  interface Intersection {
    x0: number;
    x1: number;
    y0: number;
    y1: number;
  }

  const intersections: Intersection[] = [];
  for (const rect of rects) {
    const x0 = Math.max(rect.x, tx0);
    const x1 = Math.min(rect.x + rect.width, tx1);
    const y0 = Math.max(rect.y, ty0);
    const y1 = Math.min(rect.y + rect.height, ty1);
    if (x1 <= x0 || y1 <= y0) {
      continue;
    }
    intersections.push({ x0, x1, y0, y1 });
  }

  if (intersections.length === 0) {
    return 0;
  }

  const xs = new Set<number>();
  for (const inter of intersections) {
    xs.add(inter.x0);
    xs.add(inter.x1);
  }
  const sortedXs = Array.from(xs).sort((a, b) => a - b);

  let area = 0;
  for (let i = 0; i + 1 < sortedXs.length; i += 1) {
    const a = sortedXs[i];
    const b = sortedXs[i + 1];
    if (a === undefined || b === undefined) {
      continue;
    }

    const yIntervals: Array<[number, number]> = [];
    for (const inter of intersections) {
      if (inter.x0 <= a && inter.x1 >= b) {
        yIntervals.push([inter.y0, inter.y1]);
      }
    }

    if (yIntervals.length === 0) {
      continue;
    }

    yIntervals.sort((pair1, pair2) => pair1[0] - pair2[0]);

    const merged: Array<[number, number]> = [];
    for (const [y0, y1] of yIntervals) {
      const last = merged[merged.length - 1];
      if (last !== undefined && y0 <= last[1]) {
        last[1] = Math.max(last[1], y1);
      } else {
        merged.push([y0, y1]);
      }
    }

    let totalLength = 0;
    for (const [y0, y1] of merged) {
      totalLength += y1 - y0;
    }

    area += totalLength * (b - a);
  }

  return area;
}

/**
 * The area that a rule can handle, inside the bounds; null for selector rules. It is its rect grown on every side by
 * its padding and, for displacement rules, by `maxShift` too: the place the element left is at most that far. Values
 * that are not positive numbers (a field being typed) add nothing.
 */
export function reachOf(rule: RegionRuleInput, bounds: Size): CssRect | null {
  if (rule.rect === undefined) return null;
  const add = (value: number | undefined) => (value !== undefined && value > 0 ? value : 0);
  const by = add(rule.padding) + (rule.type === "displacement" ? add(rule.maxShift) : 0);
  const x = Math.max(0, rule.rect.x - by);
  const y = Math.max(0, rule.rect.y - by);
  return {
    x,
    y,
    width: Math.min(bounds.width, rule.rect.x + rule.rect.width + by) - x,
    height: Math.min(bounds.height, rule.rect.y + rule.rect.height + by) - y,
  };
}

/**
 * Coverage of each changed area by the regions: every cluster rect (image pixels) is converted with imageToCss(rect,
 * dpr), then "covered" when coveredArea equals its area, "partial" when coveredArea > 0, else "uncovered".
 * One status per cluster, in order.
 */
export function coverageOf(
  clusters: readonly Rect[],
  regions: readonly CssRect[],
  dpr: number,
): CoverageStatus[] {
  return clusters.map((cluster) => {
    const cssRect = imageToCss(cluster, dpr);
    const covered = coveredArea(cssRect, regions);
    const area = cssRect.width * cssRect.height;
    if (covered === area) {
      return "covered";
    }
    if (covered > 0) {
      return "partial";
    }
    return "uncovered";
  });
}

/**
 * Inline style placing a rect over an image of `bounds` CSS pixels, in percent:
 * `left:<x>%;top:<y>%;width:<w>%;height:<h>%` where each value is 100 * v / bounds.width (x, width) or
 * / bounds.height (y, height), rounded to 4 decimals with Math.round(value * 1e4) / 1e4 and printed with String().
 */
export function percentStyle(rect: CssRect, bounds: Size): string {
  const pct = (v: number, total: number) => Math.round(((100 * v) / total) * 1e4) / 1e4;
  return `left:${pct(rect.x, bounds.width)}%;top:${pct(rect.y, bounds.height)}%;width:${pct(rect.width, bounds.width)}%;height:${pct(rect.height, bounds.height)}%`;
}

/**
 * Point in CSS pixels of the image from a pointer position and the image's on-screen box (getBoundingClientRect):
 * x = (clientX - box.left) / box.width * bounds.width, y = (clientY - box.top) / box.height * bounds.height
 * (not rounded, not clamped).
 */
export function pointerToCss(
  clientX: number,
  clientY: number,
  box: { left: number; top: number; width: number; height: number },
  bounds: Size,
): Point {
  return {
    x: ((clientX - box.left) / box.width) * bounds.width,
    y: ((clientY - box.top) / box.height) * bounds.height,
  };
}
