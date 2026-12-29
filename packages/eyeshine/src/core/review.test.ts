import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applyDecision,
  applyLedger,
  ledgerPath,
  makeDecision,
  pendingReviews,
  readLedger,
  recordDecisions,
} from "./review";
import { beginRun, finalizeRun, writeCheck } from "./run-store";
import type { CheckResult, RunManifest } from "./schema/manifest";

function check(id: string, extra: Partial<CheckResult> = {}): CheckResult {
  return {
    id,
    name: id,
    test: { title: id, titlePath: [id] },
    fingerprint: "fp",
    status: "ai-rescued",
    baseline: { source: "exact" },
    artifacts: { actual: `checks/${id}/actual.png` },
    regions: [],
    clusters: [],
    review: { required: true, evidenceHash: `ev-${id}` },
    durationMs: 1,
    ...extra,
  };
}

function manifest(checks: CheckResult[]): RunManifest {
  return {
    schemaVersion: 1,
    tool: { name: "eyeshine", version: "0.0.0" },
    run: {
      id: "r1",
      runner: "cli",
      startedAt: "2026-12-14T10:00:00.000Z",
      finishedAt: "2026-12-14T10:01:00.000Z",
    },
    checks,
    summary: {
      total: 0,
      passed: 0,
      failed: 0,
      new: 0,
      aiRescued: 0,
      aiRejected: 0,
      error: 0,
      pendingReview: 0,
    },
  };
}

const AT = "2026-12-14T12:00:00.000Z";

describe("makeDecision", () => {
  it("binds the decision to the evidence", () => {
    expect(makeDecision(check("a"), { action: "approve", by: " raul ", reason: " date ", at: AT })).toEqual({
      action: "approve",
      by: "raul",
      at: AT,
      reason: "date",
      evidenceHash: "ev-a",
    });
    expect(
      makeDecision(check("a"), { action: "reject", by: "raul", reason: "  ", at: AT }),
    ).not.toHaveProperty("reason");
  });

  it("only applies actions to the statuses they make sense for", () => {
    expect(() => makeDecision(check("a", { status: "failed" }), { action: "approve", by: "r" })).toThrow(
      'Cannot approve "a": its status is failed (allowed: ai-rescued)',
    );
    expect(() => makeDecision(check("a", { status: "passed" }), { action: "update", by: "r" })).toThrow(
      /allowed: ai-rescued, ai-rejected, failed/,
    );
    expect(
      makeDecision(check("a", { status: "ai-rejected" }), { action: "update", by: "r", at: AT }).action,
    ).toBe("update");
    expect(() =>
      makeDecision(check("a", { artifacts: {}, status: "failed" }), { action: "update", by: "r" }),
    ).toThrow(/no actual capture/);
    expect(() => makeDecision(check("a", { review: undefined }), { action: "approve", by: "r" })).toThrow(
      /no comparison evidence/,
    );
    expect(() => makeDecision(check("a"), { action: "approve", by: "  " })).toThrow(/name of the person/);
  });
});

describe("applyDecision / pendingReviews", () => {
  it("attaches the decision and recomputes the summary", () => {
    const m = manifest([check("a"), check("b"), check("c", { status: "passed", review: undefined })]);
    expect(pendingReviews(m)).toEqual(["a", "b"]);
    const decided = applyDecision(m, "a", makeDecision(check("a"), { action: "approve", by: "r", at: AT }));
    expect(decided.checks[0]?.review?.decision?.action).toBe("approve");
    expect(decided.summary).toMatchObject({ total: 3, aiRescued: 2, passed: 1, pendingReview: 1 });
    expect(pendingReviews(decided)).toEqual(["b"]);
    expect(m.checks[0]?.review?.decision).toBeUndefined(); // input untouched
  });

  it("refuses unknown checks and foreign evidence", () => {
    const m = manifest([check("a")]);
    const decision = makeDecision(check("a"), { action: "approve", by: "r", at: AT });
    expect(() => applyDecision(m, "zz", decision)).toThrow('No check "zz" in run r1');
    expect(() => applyDecision(m, "a", { ...decision, evidenceHash: "other" })).toThrow(/different evidence/);
  });
});

describe("ledger", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "eyeshine-review-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("records decisions, replacing earlier ones for the same evidence", async () => {
    expect(await readLedger(root, ".eyeshine")).toEqual({ version: 1, decisions: [] });
    const approve = makeDecision(check("a"), { action: "approve", by: "r", at: AT });
    await recordDecisions(root, ".eyeshine", [{ checkId: "a", decision: approve }]);
    const reject = { ...approve, action: "reject" as const };
    const otherEvidence = { ...approve, evidenceHash: "ev-a-2" };
    await recordDecisions(root, ".eyeshine", [
      { checkId: "a", decision: reject },
      { checkId: "a", decision: otherEvidence },
    ]);
    const ledger = await readLedger(root, ".eyeshine");
    expect(ledger.decisions.map((d) => [d.checkId, d.action, d.evidenceHash])).toEqual([
      ["a", "reject", "ev-a"],
      ["a", "approve", "ev-a-2"],
    ]);
    expect(JSON.parse(await readFile(ledgerPath(root, ".eyeshine"), "utf8")).version).toBe(1);
  });

  it("applies decisions only to the same check with the same evidence", () => {
    const approve = makeDecision(check("a"), { action: "approve", by: "r", at: AT });
    const ledger = {
      version: 1 as const,
      decisions: [
        { checkId: "a", ...approve },
        { checkId: "b", ...approve }, // evidence of "a", not of "b"
        {
          checkId: "c",
          ...makeDecision(check("c", { status: "failed" }), { action: "update", by: "r", at: AT }),
        },
      ],
    };
    const out = applyLedger([check("a"), check("b"), check("c"), check("d")], ledger);
    expect(out.map((c) => c.review?.decision?.action ?? null)).toEqual(["approve", null, null, null]);
  });

  it("follows a check from one project to several, and back", () => {
    const decisionOn = (checkId: string) => ({
      version: 1 as const,
      decisions: [{ checkId, ...makeDecision(check("a"), { action: "approve", by: "r", at: AT }) }],
    });
    const mobile = { ...check("a"), id: "a.mobile", variant: "mobile" };
    const decided = (checkId: string) =>
      applyLedger([mobile], decisionOn(checkId))[0]?.review?.decision?.action;
    expect([decided("a"), decided("a.mobile"), decided("a.desktop")]).toEqual([
      "approve",
      "approve",
      undefined,
    ]);
  });

  it("is applied when a run is finalised", async () => {
    await beginRun(root, ".eyeshine", { id: "20261214-100000-aaaa", runner: "cli", startedAt: AT });
    await writeCheck(root, ".eyeshine", check("home"));
    await recordDecisions(root, ".eyeshine", [
      { checkId: "home", decision: makeDecision(check("home"), { action: "approve", by: "raul", at: AT }) },
    ]);
    const { manifest: m } = await finalizeRun(root, ".eyeshine", { toolVersion: "0.0.0" });
    expect(m.checks[0]?.review?.decision?.by).toBe("raul");
    expect(m.summary.pendingReview).toBe(0);
  });

  it("rejects a corrupt ledger", async () => {
    await writeFile(join(root, "reviews.json"), JSON.stringify({ version: 2 }));
    await expect(readLedger(root, ".")).rejects.toThrow();
  });
});
