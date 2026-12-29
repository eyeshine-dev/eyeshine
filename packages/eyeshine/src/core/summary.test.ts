import { describe, expect, it } from "vitest";
import type { CheckResult } from "./schema/manifest";
import { failingCount, summarize } from "./summary";

function check(
  id: string,
  status: CheckResult["status"],
  decision?: "approve" | "reject" | "pending",
): CheckResult {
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
    ...(decision
      ? {
          review: {
            required: true,
            evidenceHash: "h",
            ...(decision === "pending"
              ? {}
              : {
                  decision: {
                    action: decision,
                    by: "ana",
                    at: "2026-12-28T10:00:00.000Z",
                    evidenceHash: "h",
                  },
                }),
          },
        }
      : {}),
    durationMs: 1,
  };
}

describe("summarize", () => {
  it("counts rejected rescues apart from pending and approved ones", () => {
    const summary = summarize([
      check("a", "ai-rescued", "reject"),
      check("b", "ai-rescued", "approve"),
      check("c", "ai-rescued", "pending"),
      check("d", "passed"),
    ]);
    expect(summary).toMatchObject({ total: 4, passed: 1, aiRescued: 3, pendingReview: 1, rejected: 1 });
  });

  it("omits the count when nobody rejected anything", () => {
    expect(summarize([check("a", "ai-rescued", "approve")])).not.toHaveProperty("rejected");
  });
});

describe("failingCount", () => {
  it("adds every status that fails the run and the rejected rescues", () => {
    const failing = (checks: CheckResult[]) => failingCount(summarize(checks));
    expect(failing([check("a", "passed"), check("b", "new"), check("c", "ai-rescued", "pending")])).toBe(0);
    expect(failing([check("a", "ai-rescued", "approve")])).toBe(0);
    expect(failing([check("a", "ai-rescued", "reject")])).toBe(1);
    expect(failing([check("a", "failed"), check("b", "ai-rejected"), check("c", "error")])).toBe(3);
  });
});
