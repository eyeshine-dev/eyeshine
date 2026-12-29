import { describe, expect, it } from "vitest";
import { defineConfig, resolveConfig } from "./config";
import { RunManifestSchema } from "./manifest";
import { RegionRuleSchema } from "./regions";

describe("resolveConfig", () => {
  it("applies every default to an empty config", () => {
    const config = resolveConfig();
    expect(config).toMatchObject({
      baselinesDir: "eyeshine/baselines",
      regionsDir: "eyeshine/regions",
      outputDir: ".eyeshine",
      comparison: { threshold: 0.1, includeAA: false, maxDiffRatio: 0, clusterMergeDistance: 8 },
      stabilize: { animations: "disabled", caret: "hide", waitForFonts: true, hide: [], settleMs: 0 },
      fingerprint: { browser: true, viewport: true, dpr: true, platform: true },
      fallback: "off",
      review: { failOnPending: false },
    });
    expect(config.ai).toBeUndefined();
    expect(config.missingBaseline).toBeUndefined();
  });

  it("applies AI defaults", () => {
    const config = resolveConfig(
      defineConfig({
        ai: { provider: { type: "openai-compatible", baseURL: "http://localhost:11434/v1", model: "m" } },
      }),
    );
    expect(config.ai).toMatchObject({
      explain: true,
      rescue: "review",
      minConfidence: 0.7,
      cache: true,
      maxConcurrency: 2,
      timeoutMs: 60_000,
      language: "en",
    });
  });

  it("keeps partial nested values and fills the rest", () => {
    const config = resolveConfig({ comparison: { threshold: 0.2 } });
    expect(config.comparison).toEqual({
      threshold: 0.2,
      includeAA: false,
      maxDiffRatio: 0,
      clusterMergeDistance: 8,
    });
  });

  it("rejects invalid values", () => {
    expect(() => resolveConfig({ comparison: { threshold: 2 } })).toThrow();
    expect(() =>
      resolveConfig({ ai: { provider: { type: "openai-compatible", baseURL: "nope", model: "m" } } }),
    ).toThrow();
  });
});

describe("RegionRuleSchema", () => {
  it("accepts a selector or a rect", () => {
    expect(RegionRuleSchema.parse({ type: "ignore", selector: ".clock" })).toEqual({
      type: "ignore",
      selector: ".clock",
    });
    expect(
      RegionRuleSchema.parse({
        type: "displacement",
        rect: { x: 0, y: 0, width: 10, height: 10 },
        maxShift: 5,
      }),
    ).toEqual({
      type: "displacement",
      rect: { x: 0, y: 0, width: 10, height: 10 },
      maxShift: 5,
      maxDiffRatio: 0,
    });
  });

  it("requires exactly one target", () => {
    expect(() => RegionRuleSchema.parse({ type: "ignore" })).toThrow();
    expect(() =>
      RegionRuleSchema.parse({ type: "ignore", selector: ".a", rect: { x: 0, y: 0, width: 1, height: 1 } }),
    ).toThrow();
  });

  it("requires a prompt for AI regions", () => {
    expect(() => RegionRuleSchema.parse({ type: "ai", selector: ".promo" })).toThrow();
  });
});

describe("RunManifestSchema", () => {
  it("accepts a minimal manifest", () => {
    const manifest = {
      schemaVersion: 1,
      tool: { name: "eyeshine", version: "0.0.0" },
      run: { id: "r1", runner: "playwright", startedAt: "2026-12-14T10:00:00.000Z" },
      checks: [
        {
          id: "home",
          name: "home",
          test: { title: "home", titlePath: ["home"] },
          fingerprint: "chromium-1280x720@1x-linux",
          status: "passed",
          baseline: { source: "exact" },
          artifacts: {},
          durationMs: 12,
        },
      ],
      summary: {
        total: 1,
        passed: 1,
        failed: 0,
        new: 0,
        aiRescued: 0,
        aiRejected: 0,
        error: 0,
        pendingReview: 0,
      },
    };
    const parsed = RunManifestSchema.parse(manifest);
    expect(parsed.checks[0]?.regions).toEqual([]);
    expect(parsed.checks[0]?.clusters).toEqual([]);
  });
});
