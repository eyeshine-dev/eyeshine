import { describe, expect, it } from "vitest";
import { formatCheckLine, formatCounts, formatRunSummary, statusSymbol } from "./messages";
import type { CheckResult, RunManifest } from "./schema/manifest";

function check(id: string, status: CheckResult["status"], message?: string): CheckResult {
  return {
    id,
    name: id,
    test: { title: id, titlePath: [id] },
    fingerprint: "fp",
    status,
    ...(message ? { message } : {}),
    baseline: { source: "exact" },
    artifacts: {},
    regions: [],
    clusters: [],
    durationMs: 1,
  };
}

const zero = {
  total: 0,
  passed: 0,
  failed: 0,
  new: 0,
  aiRescued: 0,
  aiRejected: 0,
  error: 0,
  pendingReview: 0,
};

function manifest(checks: CheckResult[], summary: RunManifest["summary"]): RunManifest {
  return {
    schemaVersion: 1,
    tool: { name: "eyeshine", version: "1.0.0" },
    run: { id: "r", runner: "playwright", startedAt: "2026-12-14T10:00:00.000Z" },
    checks,
    summary,
  };
}

describe("statusSymbol", () => {
  it.each([
    ["error", "!"],
    ["failed", "✗"],
    ["ai-rejected", "✗"],
    ["ai-rescued", "◐"],
    ["new", "+"],
    ["passed", "✓"],
  ] as const)("%s → %s", (status, symbol) => {
    expect(statusSymbol(status)).toBe(symbol);
  });
});

describe("formatCounts", () => {
  it("lists non-zero counts in order", () => {
    expect(
      formatCounts({ ...zero, total: 12, passed: 9, new: 1, failed: 1, aiRescued: 1, pendingReview: 1 }),
    ).toBe("9 passed, 1 new, 1 failed, 1 ai-rescued (1 pending review)");
    expect(formatCounts({ ...zero, total: 3, error: 1, aiRejected: 2 })).toBe("2 ai-rejected, 1 error");
  });

  it("handles empty runs", () => {
    expect(formatCounts(zero)).toBe("no checks");
  });

  it("mentions the rescues a person rejected", () => {
    const rescued = { ...zero, total: 3, passed: 1, aiRescued: 2 };
    expect(formatCounts({ ...rescued, rejected: 1 })).toBe("1 passed, 2 ai-rescued (1 rejected)");
    expect(formatCounts({ ...rescued, rejected: 1, pendingReview: 1 })).toBe(
      "1 passed, 2 ai-rescued (1 pending review, 1 rejected)",
    );
  });
});

describe("formatCheckLine", () => {
  it("uses the message or the status", () => {
    expect(formatCheckLine(check("cart--total", "failed", "3 pixels differ"))).toBe(
      "  ✗ cart--total: 3 pixels differ",
    );
    expect(formatCheckLine(check("home", "new"))).toBe("  + home: new");
  });
});

describe("formatRunSummary", () => {
  it("lists the warnings of passed checks too", () => {
    const passed = { ...check("home", "passed"), warnings: ["first", "second"] };
    expect(formatRunSummary(manifest([passed], { ...zero, total: 1, passed: 1 }), "/run")).toBe(
      "eyeshine: 1 check — 1 passed\n  ⚠ home: first\n  ⚠ home: second\nRun: /run",
    );
  });

  it("lists the warnings of the configuration first", () => {
    const passed = { ...check("home", "passed"), warnings: ["second"] };
    const run = { ...manifest([passed], { ...zero, total: 1, passed: 1 }), warnings: ["first"] };
    expect(formatRunSummary(run, "/run")).toContain("\n  ⚠ eyeshine.config: first\n  ⚠ home: second\n");
  });

  it("summarises the run and lists problems by severity", () => {
    const checks = [
      check("b-new", "new", "New baseline"),
      check("a-ok", "passed", "Matches baseline"),
      check("z-fail", "failed", "differs"),
      check("c-fail", "failed", "differs too"),
      check("d-err", "error", "boom"),
    ];
    const text = formatRunSummary(
      manifest(checks, { ...zero, total: 5, passed: 1, new: 1, failed: 2, error: 1 }),
      "/tmp/run",
    );
    expect(text).toBe(
      [
        "eyeshine: 5 checks — 1 passed, 1 new, 2 failed, 1 error",
        "  ! d-err: boom",
        "  ✗ c-fail: differs too",
        "  ✗ z-fail: differs",
        "  + b-new: New baseline",
        "Run: /tmp/run",
      ].join("\n"),
    );
  });

  it("says how to answer the questions without a recorded answer, once each", () => {
    const verdict = { kind: "region", explanation: "e", provider: "p", model: "m", cacheKey: "k" } as const;
    const asks = (id: string, unanswered: string) => ({
      ...check(id, "failed"),
      ai: { verdicts: [{ ...verdict, cached: false, error: "e", unanswered }] },
    });
    const run = manifest([asks("a", "k1"), asks("b", "k1")], { ...zero, total: 2, failed: 2 });
    expect(formatRunSummary(run, "/r")).toContain(
      '\n  ? 1 question has no recorded answer: ask your model with "eyeshine record"\nRun: /r',
    );
    const onCi = { ...run, checks: [asks("a", "k1"), asks("b", "k2")] };
    onCi.run = { ...run.run, ci: { provider: "gitlab" } };
    expect(formatRunSummary(onCi, "/r")).toContain(
      '\n  ? 2 questions have no recorded answer: download this run and ask your model with "eyeshine record --from <file>"\n',
    );
    onCi.run = { ...run.run, ci: { provider: "github-actions", pr: 7 } };
    expect(formatRunSummary(onCi, "/r")).toContain(
      'ask your model, on your computer, with "eyeshine record --pr 7"',
    );
  });

  it("uses the singular for one check", () => {
    const text = formatRunSummary(manifest([check("a", "passed")], { ...zero, total: 1, passed: 1 }), "dir");
    expect(text).toBe("eyeshine: 1 check — 1 passed\nRun: dir");
  });
});
