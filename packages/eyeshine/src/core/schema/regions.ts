// Region rules authored by users (in test code, config or the review UI).
// Rects here are in CSS pixels of the captured page; the runtime converts them to
// image pixels with the device pixel ratio before calling the engine.
import { z } from "zod";

export const CssRectSchema = z.object({
  x: z.number().min(0),
  y: z.number().min(0),
  width: z.number().positive(),
  height: z.number().positive(),
});
export type CssRect = z.infer<typeof CssRectSchema>;

/** An element measured in the browser: its box and how far its shadow reaches on each side (CSS pixels). */
export interface MeasuredRect extends CssRect {
  shadow?: { top: number; right: number; bottom: number; left: number };
}

const regionBase = {
  /** Human-readable label shown in reports and given to the AI. */
  name: z.string().min(1).max(120).optional(),
  /** CSS selector resolved at capture time (every match becomes one rect). */
  selector: z.string().min(1).optional(),
  /** Fixed rectangle in CSS pixels. */
  rect: CssRectSchema.optional(),
  /** Grows the target by this many CSS pixels on every side (shadows, focus rings, soft edges). Default 0. */
  padding: z.number().int().min(0).max(200).optional(),
  /** The element may be missing from the page: no warning when `selector` matches nothing. Default false. */
  optional: z.boolean().optional(),
};

export const IgnoreRegionSchema = z.object({ ...regionBase, type: z.literal("ignore") });

export const ToleranceRegionSchema = z.object({
  ...regionBase,
  type: z.literal("tolerance"),
  /** Allowed ratio of differing pixels inside the region, 0..1. */
  maxDiffRatio: z.number().min(0).max(1),
});

export const DisplacementRegionSchema = z.object({
  ...regionBase,
  type: z.literal("displacement"),
  /** Maximum distance in CSS pixels the content may move in any direction. */
  maxShift: z.number().int().min(1).max(500),
  /** Allowed ratio of differing pixels once the content is re-aligned, 0..1. */
  maxDiffRatio: z.number().min(0).max(1).default(0),
});

export const AiRegionSchema = z.object({
  ...regionBase,
  type: z.literal("ai"),
  /** Natural-language rule the AI uses to judge differences inside the region. */
  prompt: z.string().min(1).max(2000),
});

export const RegionRuleSchema = z
  .discriminatedUnion("type", [
    IgnoreRegionSchema,
    ToleranceRegionSchema,
    DisplacementRegionSchema,
    AiRegionSchema,
  ])
  .superRefine((region, ctx) => {
    const targets = Number(region.selector !== undefined) + Number(region.rect !== undefined);
    if (targets !== 1) {
      ctx.addIssue({
        code: "custom",
        message: "A region needs exactly one target: `selector` or `rect`.",
        path: ["selector"],
      });
    }
  });

/** Region rule as written by users (defaults not applied yet). */
export type RegionRuleInput = z.input<typeof RegionRuleSchema>;
/** Region rule after validation (defaults applied). */
export type RegionRule = z.output<typeof RegionRuleSchema>;

/** Sidecar file `<regionsDir>/<checkId>.json`, written by the review UI. */
export const RegionsFileSchema = z.object({
  $schema: z.string().optional(),
  version: z.literal(1),
  checkId: z.string().min(1),
  regions: z.array(RegionRuleSchema),
});
export type RegionsFile = z.output<typeof RegionsFileSchema>;
