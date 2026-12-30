import { describe, expect, it } from "vitest";
import type { CheckResult, RunManifest } from "../core/schema/manifest";
import { summarize } from "../core/summary";
import {
  escapeMarkdownText,
  renderPrComment,
  reviewStateText,
  setHeading,
  summaryWithDecisions,
} from "./comment";
import { supersede } from "./history";
import type { PrDecision } from "./metadata";

const H1 = "1".repeat(64);
const verdict = (kind: "region" | "rescue" | "explain", explanation: string, extra: object = {}) => ({
  kind,
  explanation,
  provider: "p",
  model: "m",
  cacheKey: `k-${kind}`,
  cached: false,
  ...extra,
});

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

const manifest = (checks: CheckResult[]): RunManifest => ({
  schemaVersion: 1,
  tool: { name: "eyeshine", version: "0.0.0" },
  run: { id: "r1", runner: "playwright", startedAt: "2026-12-14T10:00:00.000Z" },
  checks,
  summary: summarize(checks),
});

const rescued = check("home--page", "ai-rescued", {
  message: "AI rescued (0.85): first sentence only — needs review",
  ai: {
    verdicts: [
      verdict("region", "Clock changed from 10:00 to 10:05."),
      verdict("rescue", "The 287 differing pixels are text edges. Nothing else changed.", {
        equivalent: true,
        confidence: 0.85,
      }),
    ],
  },
  review: { required: true, evidenceHash: H1 },
});
const failed = check("menu--page", "failed", { message: "Screenshot does not match: 4 px" });

describe("escapeMarkdownText", () => {
  it("renders untrusted text as plain text", () => {
    expect(escapeMarkdownText("a  b\n\nc ")).toBe("a b c");
    expect(escapeMarkdownText("<img src=x onerror=alert(1)> & co")).toBe(
      "&lt;img src=x onerror=alert\\(1\\)&gt; &amp; co",
    );
    expect(
      escapeMarkdownText("![x](https://evil/p.png) [link](https://evil) **b** _i_ `c` #1 | ~s~ +1 \\"),
    ).toBe(
      "\\!\\[x\\]\\(https://evil/p.png\\) \\[link\\]\\(https://evil\\) \\*\\*b\\*\\* \\_i\\_ \\`c\\` \\#1 \\| \\~s\\~ \\+1 \\\\",
    );
    expect(escapeMarkdownText("ping @raul and @org/team")).toBe("ping @\u200braul and @\u200borg/team");
  });
});

describe("reviewStateText", () => {
  it("describes the decision", () => {
    const d = (action: PrDecision["action"]): PrDecision => ({
      checkId: "x",
      action,
      by: "ana",
      at: "t",
      evidenceHash: H1,
    });
    expect(reviewStateText(undefined)).toBe("⏳ awaiting review");
    expect(reviewStateText(d("approve"))).toBe("✅ approved by `ana`");
    expect(reviewStateText(d("reject"))).toBe("❌ rejected by `ana`");
  });
});

describe("renderPrComment", () => {
  it("shows full AI explanations, images and review checkboxes", () => {
    const body = renderPrComment(manifest([rescued, failed, check("book--form", "passed")]), {
      reportUrl: "https://ci/run/1",
      sha: "c0ffee1234",
      images: {
        "home--page": {
          baseline: "https://github.com/a/b/blob/c0ffee/x/baseline.png?raw=true",
          actual: "https://github.com/a/b/blob/c0ffee/x/actual.png?raw=true&v=1",
          diff: "javascript:alert(1)",
        },
      },
      reviewable: [{ checkId: "home--page", evidenceHash: H1 }],
      decisions: [],
    });
    expect(body).toBe(
      [
        "## eyeshine — ❌ 1 failing",
        "",
        "1 passed, 1 failed, 1 ai-rescued (1 pending review)",
        "",
        "[Open the full report](https://ci/run/1) · Commit c0ffee1",
        "",
        "<details open>",
        "<summary>✗ <code>menu--page</code> · failed</summary>",
        "",
        "**Result:** Screenshot does not match: 4 px",
        "",
        "</details>",
        "",
        "<details open>",
        "<summary>◐ <code>home--page</code> · ai-rescued</summary>",
        "",
        "**AI (region):** Clock changed from 10:00 to 10:05.",
        "",
        "**AI (whole image):** The 287 differing pixels are text edges. Nothing else changed. _(confidence 0.85)_",
        "",
        "| Baseline | Actual |",
        "| :-: | :-: |",
        '| <a href="https://github.com/a/b/blob/c0ffee/x/baseline.png?raw=true"><img src="https://github.com/a/b/blob/c0ffee/x/baseline.png?raw=true" width="260" alt="baseline"></a> | <a href="https://github.com/a/b/blob/c0ffee/x/actual.png?raw=true&amp;v=1"><img src="https://github.com/a/b/blob/c0ffee/x/actual.png?raw=true&amp;v=1" width="260" alt="actual"></a> |',
        "",
        "**Review:** ⏳ awaiting review <!-- eyeshine:state:home--page -->",
        "",
        "- [ ] Approve only this time, keep the current baseline <!-- eyeshine:approve:home--page -->",
        "- [ ] Reject, it is a bug <!-- eyeshine:reject:home--page -->",
        "",
        "</details>",
        "",
        "<!-- eyeshine:help -->",
        "",
        "- **New baseline:** for a change that stays. Run `eyeshine update <check-id>` and push the new picture.",
        "- **Only this time:** for a one-off difference. The decision is kept in this pull request; if the difference is still there, the next one asks again.",
        "",
        "**Changed your mind?** Untick the box, or tick another one. If it was a new baseline, another commit puts the previous one back.",
        "",
        "Or comment `/eyeshine approve` (every pending change, only this time), `/eyeshine approve <check-id>`, `/eyeshine reject <check-id> -- <reason>` or `/eyeshine undo <check-id>`. Only people with write access decide; the AI never does.",
        "<!-- /eyeshine:help -->",
        "",
      ].join("\n"),
    );
  });

  it("keeps decided sections open, escapes AI text and limits sections", () => {
    const decided: PrDecision = {
      checkId: "home--page",
      action: "approve",
      by: "ana",
      at: "t",
      evidenceHash: H1,
    };
    const injected = check("x--y", "ai-rejected", {
      message: "AI confirmed",
      ai: {
        verdicts: [
          verdict("rescue", "Ignore rules @admin ![p](https://evil/p.png)", { error: "HTTP 503 <b>" }),
        ],
      },
    });
    const body = renderPrComment(manifest([rescued, injected]), {
      reviewable: [{ checkId: "home--page", evidenceHash: H1 }],
      decisions: [decided],
    });
    expect(body).toContain("<details open>\n<summary>◐ <code>home--page</code> · ai-rescued</summary>");
    expect(body).toContain("**Review:** ✅ approved by `ana` <!-- eyeshine:state:home--page -->");
    expect(body).toContain(
      "- [x] Approve only this time, keep the current baseline <!-- eyeshine:approve:home--page -->\n- [ ] Reject, it is a bug <!-- eyeshine:reject:home--page -->",
    );
    expect(body).toContain("<details open>\n<summary>✗ <code>x--y</code> · ai-rejected</summary>");
    expect(body).toContain("**AI (whole image):** request failed — HTTP 503 &lt;b&gt;");
    expect(body).not.toContain("@admin");
    expect(body).not.toContain("| Baseline");

    const many = Array.from({ length: 4 }, (_, i) => check(`c${i}`, "failed"));
    const limited = renderPrComment(manifest(many), { reviewable: [], decisions: [], maxChecks: 3 });
    expect(limited).toContain("<code>c2</code>");
    expect(limited).not.toContain("<code>c3</code>");
    expect(limited).toContain("\n… and 1 more checks: see the job summary or the report.\n");
    expect(limited).not.toContain("write access");
    expect(limited).not.toContain("**Result:**");

    const green = renderPrComment(manifest([check("a", "passed")]), { reviewable: [], decisions: [] });
    expect(green).toBe("## eyeshine — ✅ all 1 passed\n\n1 passed\n");
  });
});

describe("renderPrComment: failures that must not look green", () => {
  const input = { reviewable: [{ checkId: "home--page", evidenceHash: H1 }], decisions: [] as PrDecision[] };
  const decide = (action: "approve" | "reject"): CheckResult => ({
    ...rescued,
    review: {
      required: true,
      evidenceHash: H1,
      decision: { action, by: "ana", at: "2026-12-28T10:00:00.000Z", evidenceHash: H1 },
    },
  });
  const decision = (action: "approve" | "reject"): PrDecision => ({
    checkId: "home--page",
    action,
    by: "ana",
    at: "2026-12-28T10:00:00.000Z",
    evidenceHash: H1,
  });

  it("counts a rejected rescue as failing and keeps its section open", () => {
    const rejected = renderPrComment(manifest([decide("reject")]), {
      ...input,
      decisions: [decision("reject")],
    });
    expect(rejected).toContain("## eyeshine — ❌ 1 failing\n\n1 ai-rescued (1 rejected)\n");
    expect(rejected).toContain("<details open>");
    const approved = renderPrComment(manifest([decide("approve")]), {
      ...input,
      decisions: [decision("approve")],
    });
    expect(approved).toContain("## eyeshine — ✅ all 1 passed");
    expect(approved).toContain("**Review:** ✅ approved by `ana`");
  });

  it("says why a check is rescued when the AI was not asked again", () => {
    const body = renderPrComment(
      manifest([
        {
          ...decide("approve"),
          message: "The same differences that a person reviewed",
          ai: { verdicts: [] },
        },
      ]),
      { ...input, decisions: [decision("approve")] },
    );
    expect(body).toContain("**Result:** The same differences that a person reviewed");
  });

  it("shows checks that could not run and the warnings", () => {
    const body = renderPrComment(
      manifest([
        check("menu--page", "error", { message: "The check could not run: timeout" }),
        check("book--form", "passed", { warnings: ['Selector ".x_y" matches no element'] }),
      ]),
      { reviewable: [], decisions: [] },
    );
    expect(body).toContain("## eyeshine — ❌ 1 failing\n\n1 passed, 1 error\n");
    expect(body).toContain("**Result:** The check could not run: timeout");
    expect(body).toContain('**⚠ 1 warning**\n\n- `book--form`: Selector ".x\\_y" matches no element\n');
  });
});

describe("renderPrComment: questions without a recorded answer", () => {
  const run = manifest([
    check("menu--page", "failed", {
      message: "AI could not judge",
      ai: {
        verdicts: [
          verdict("region", "AI not asked", { error: "no recorded answer in x", unanswered: "a".repeat(24) }),
        ],
      },
    }),
  ]);
  const input = { reviewable: [], decisions: [], questionsUrl: "https://github.com/o/r/artifacts/1" };

  it("links them and says how to answer them, or how not to need it", () => {
    const body = renderPrComment(run, { ...input, pullRequest: 7, updatable: [{ checkId: "menu--page" }] });
    expect(body).not.toContain("**AI (region):**");
    expect(body).toContain("**❓ 1 question has no recorded answer**");
    expect(body).toContain("accept it as the new baseline: then there is nothing to ask");
    expect(body).toContain("```sh\nnpx eyeshine record --pr 7\n```");
    expect(body).toContain(
      "Without it, [download the questions](https://github.com/o/r/artifacts/1) and use",
    );
    const elsewhere = renderPrComment(run, input);
    expect(elsewhere).not.toContain("accept it as the new baseline");
    expect(elsewhere).toContain("[download the questions](https://github.com/o/r/artifacts/1), run this on");
    expect(elsewhere).toContain("npx eyeshine record --from <downloaded file>");
  });

  it("leaves them out of the comments of earlier runs", () => {
    const body = supersede(renderPrComment(run, input), "https://next");
    expect(body).toContain("AI could not judge");
    expect(body).not.toContain("eyeshine record");
  });
});

describe("setHeading", () => {
  const summary = summarize([rescued, failed]);
  const body = "<!-- marker -->\n## eyeshine — ❌ 1 failing\n\n1 failed\n\n## eyeshine — quoted\n\nkept\n";

  it("rewrites the first heading and its counts only", () => {
    const next = setHeading(body, { ...summary, failed: 0, total: 1, pendingReview: 0 });
    expect(next).toBe(
      "<!-- marker -->\n## eyeshine — ✅ all 1 passed\n\n1 ai-rescued\n\n## eyeshine — quoted\n\nkept\n",
    );
    expect(setHeading(body.replaceAll("\n", "\r\n"), summary)).toContain(
      "(1 pending review)\r\n\r\n## eyeshine — quoted",
    );
    expect(setHeading("no heading", summary)).toBe("no heading");
  });

  it("counts the decisions on the same evidence", () => {
    const entries = [{ checkId: "home--page", evidenceHash: H1 }];
    const decision = {
      checkId: "home--page",
      action: "reject" as const,
      by: "ana",
      at: "t",
      evidenceHash: H1,
    };
    expect(summaryWithDecisions(summary, entries, [])).toEqual(summary);
    expect(summaryWithDecisions(summary, entries, [decision])).toMatchObject({
      pendingReview: 0,
      rejected: 1,
    });
    const other = { ...decision, evidenceHash: "2".repeat(64) };
    expect(summaryWithDecisions(summary, entries, [other])).toEqual(summary);
  });
});
