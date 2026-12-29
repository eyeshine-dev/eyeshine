import { describe, expect, it } from "vitest";
import { COMMENT_MARKER, formatMarkdownSummary, formatPullRequestComment } from "./markdown-summary";
import type { CheckResult, RunManifest } from "./schema/manifest";

function check(id: string, status: CheckResult["status"], extra: Partial<CheckResult> = {}): CheckResult {
  return {
    id,
    name: id,
    test: { title: id, titlePath: [id] },
    fingerprint: "fp",
    status,
    baseline: { source: "exact" },
    artifacts: {},
    regions: [],
    clusters: [],
    durationMs: 1,
    ...extra,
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

function manifest(checks: CheckResult[], summary: Partial<RunManifest["summary"]>): RunManifest {
  return {
    schemaVersion: 1,
    tool: { name: "eyeshine", version: "1.0.0" },
    run: { id: "r", runner: "playwright", startedAt: "2026-12-14T10:00:00.000Z" },
    checks,
    summary: { ...zero, ...summary },
  };
}

const review = (decided: boolean) => ({
  required: true,
  evidenceHash: "h",
  ...(decided
    ? {
        decision: {
          action: "approve" as const,
          by: "raul",
          at: "2026-12-14T10:00:00.000Z",
          evidenceHash: "h",
        },
      }
    : {}),
});

describe("formatMarkdownSummary", () => {
  it("summarises a failing run with a table ordered by severity and id", () => {
    const m = manifest(
      [
        check("home", "passed"),
        check("menu", "failed", { message: "12 pixels differ | in 1 area(s)\nsee diff" }),
        check("book", "ai-rescued", { message: "AI: clock changed", review: review(false) }),
        check("about", "failed", { message: "size changed" }),
        check("cart", "new"),
        check("crash", "error", { message: "timeout" }),
      ],
      { total: 6, passed: 1, failed: 2, new: 1, aiRescued: 1, error: 1, pendingReview: 1 },
    );
    expect(formatMarkdownSummary(m, { reportUrl: "https://ci.example/run/1" })).toBe(
      [
        "## eyeshine — ❌ 3 failing",
        "",
        "1 passed, 1 new, 2 failed, 1 ai-rescued, 1 error (1 pending review)",
        "",
        "[Open the full report](https://ci.example/run/1)",
        "",
        "| Status | Check | Details |",
        "| --- | --- | --- |",
        "| ! error | `crash` | timeout |",
        "| ✗ failed | `about` | size changed |",
        "| ✗ failed | `menu` | 12 pixels differ \\| in 1 area(s) see diff |",
        "| ◐ ai-rescued | `book` | AI: clock changed — needs review |",
        "| + new | `cart` |  |",
        "",
      ].join("\n"),
    );
  });

  it("uses the pending-review headline when nothing fails", () => {
    const m = manifest(
      [
        check("book", "ai-rescued", { review: review(false) }),
        check("x", "ai-rescued", { review: review(true) }),
      ],
      {
        total: 2,
        aiRescued: 2,
        pendingReview: 1,
      },
    );
    const text = formatMarkdownSummary(m);
    expect(text.split("\n")[0]).toBe("## eyeshine — 🟡 1 pending review");
    expect(text).toContain("| ◐ ai-rescued | `book` | — needs review |");
    expect(text).toContain("| ◐ ai-rescued | `x` |  |");
    expect(text).not.toContain("Open the full report");
  });

  it("reports all-passed and empty runs without a table", () => {
    expect(
      formatMarkdownSummary(manifest([check("a", "passed"), check("b", "passed")], { total: 2, passed: 2 })),
    ).toBe("## eyeshine — ✅ all 2 passed\n\n2 passed\n");
    expect(formatMarkdownSummary(manifest([], {}))).toBe("## eyeshine — ✅ no checks\n\nno checks\n");
  });

  it("is red when a person rejected an AI rescue", () => {
    const m = manifest([check("book", "ai-rescued"), check("home", "passed")], {
      total: 2,
      passed: 1,
      aiRescued: 1,
      rejected: 1,
    });
    expect(formatMarkdownSummary(m)).toContain(
      "## eyeshine — ❌ 1 failing\n\n1 passed, 1 ai-rescued (1 rejected)\n",
    );
  });

  it("lists warnings as plain text, also when every check passed", () => {
    const one = manifest([check("home", "passed", { warnings: ['Selector "[a*=b]" matches no element'] })], {
      total: 1,
      passed: 1,
    });
    expect(formatMarkdownSummary(one)).toBe(
      '## eyeshine — ✅ all 1 passed\n\n1 passed\n\n**⚠ 1 warning**\n\n- `home`: Selector "\\[a\\*=b\\]" matches no element\n',
    );
    const many = Array.from({ length: 22 }, (_, i) => check(`c${i}`, "passed", { warnings: ["w"] }));
    const text = formatMarkdownSummary(manifest(many, { total: 22, passed: 22 }));
    expect(text).toContain("**⚠ 22 warnings**");
    expect(text.match(/^- `c\d+`: w$/gm)).toHaveLength(20);
    expect(text.endsWith("- … and 2 more\n")).toBe(true);
  });

  it("truncates long tables", () => {
    const checks = Array.from({ length: 5 }, (_, i) => check(`c${i}`, "failed"));
    const text = formatMarkdownSummary(manifest(checks, { total: 5, failed: 5 }), { maxRows: 2 });
    expect(text.match(/^\| ✗ failed/gm)).toHaveLength(2);
    expect(text.endsWith("\n\n… and 3 more\n")).toBe(true);
  });
});

describe("formatPullRequestComment", () => {
  it("prefixes the hidden marker", () => {
    const m = manifest([], {});
    expect(formatPullRequestComment(m)).toBe(`${COMMENT_MARKER}\n${formatMarkdownSummary(m)}`);
    expect(COMMENT_MARKER).toBe("<!-- eyeshine:summary -->");
  });
});
