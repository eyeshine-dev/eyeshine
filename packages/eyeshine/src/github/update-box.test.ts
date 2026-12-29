import { describe, expect, it } from "vitest";
import type { RunManifest } from "../core/schema/manifest";
import { markUpdated, newlyTickedUpdates, tickedUpdates } from "./checkboxes";
import { renderPrComment } from "./comment";

const manifest = {
  schemaVersion: 1,
  tool: { name: "eyeshine", version: "0.0.0" },
  run: {
    id: "r1",
    runner: "playwright",
    startedAt: "2026-12-14T10:00:00.000Z",
    finishedAt: "2026-12-14T10:00:01.000Z",
  },
  checks: [
    {
      id: "home",
      name: "home",
      test: { title: "home", titlePath: ["home"], file: "e2e/x.spec.ts", project: "chromium", retry: 0 },
      fingerprint: "fp",
      status: "failed",
      message: "Screenshot differs",
      baseline: { source: "exact" },
      artifacts: { actual: "home/actual.png" },
      regions: [],
      clusters: [],
      durationMs: 1,
    },
  ],
  summary: {
    total: 1,
    passed: 0,
    failed: 1,
    new: 0,
    aiRescued: 0,
    aiRejected: 0,
    error: 0,
    pendingReview: 0,
  },
} as unknown as RunManifest;

describe("renderPrComment with updatable checks", () => {
  it("adds the update box and the help line", () => {
    const body = renderPrComment(manifest, {
      reviewable: [],
      decisions: [],
      updatable: [{ checkId: "home" }],
    });
    expect(body).toContain(
      "**Result:** Screenshot differs\n\n- [ ] Approve and make it the new baseline <!-- eyeshine:update:home -->\n\n</details>",
    );
    expect(body.split("\n").slice(-7)).toEqual([
      "<!-- eyeshine:help -->",
      "",
      "**Approve and make it the new baseline** (or `/eyeshine update <check-id>`): the capture is committed to this branch and the visual tests run again. Only people with write access decide; the AI never does.",
      "",
      "**Changed your mind?** Untick the box, or comment `/eyeshine undo <check-id>`: another commit puts the previous baseline back.",
      "<!-- /eyeshine:help -->",
      "",
    ]);
  });

  it("offers the three decisions in one list when the AI rescued the check, and explains both approvals", () => {
    const rescued = { ...manifest, checks: manifest.checks.map((c) => ({ ...c, status: "ai-rescued" })) };
    const body = renderPrComment(rescued as RunManifest, {
      reviewable: [{ checkId: "home", evidenceHash: "e".repeat(64) }],
      decisions: [],
      updatable: [{ checkId: "home" }],
    });
    expect(body).toContain(
      [
        "- [ ] Approve and make it the new baseline <!-- eyeshine:update:home -->",
        "- [ ] Approve only this time, keep the current baseline <!-- eyeshine:approve:home -->",
        "- [ ] Reject, it is a bug <!-- eyeshine:reject:home -->",
        "",
      ].join("\n"),
    );
    expect(body).toContain(
      "- **New baseline:** for a change that stays. The capture is committed to this branch and the visual tests run again.\n- **Only this time:**",
    );
    expect(body).toContain(
      "Or comment `/eyeshine update <check-id>`, `/eyeshine approve` (every pending change",
    );
  });

  it("renders as before without updatable checks", () => {
    const body = renderPrComment(manifest, { reviewable: [], decisions: [] });
    expect(body).not.toContain("eyeshine:update");
    expect(body).not.toContain("new baseline");
  });
});

describe("update boxes", () => {
  const box = (mark: string, id: string, rest = "") =>
    `- [${mark}] Approve and make it the new baseline <!-- eyeshine:update:${id} -->${rest}`;

  it("finds ticked and newly ticked update boxes", () => {
    const before = [
      box(" ", "home"),
      box("x", "menu"),
      "- [x] Approve only this time, keep the current baseline <!-- eyeshine:approve:cart -->",
    ].join("\n");
    const after = [
      box("X", "home"),
      box("x", "menu"),
      box("x", "home"),
      "  * [x] Accept <!-- eyeshine:update:cart -->\r",
    ].join("\n");
    expect(tickedUpdates(before)).toEqual(["menu"]);
    expect(tickedUpdates(after)).toEqual(["home", "menu", "cart"]);
    expect(newlyTickedUpdates(before, after)).toEqual(["home", "cart"]);
    expect(newlyTickedUpdates(after, before)).toEqual([]);
  });

  it("marks a box as updated and back", () => {
    const body = [
      "intro",
      box(" ", "home"),
      `  * [ ] Accept <!-- eyeshine:update:menu -->\r`,
      box(" ", "cart"),
    ].join("\n");
    const updated = markUpdated(body, "home", "committed in abc1234 by @ana");
    expect(updated).toBe(
      [
        "intro",
        box("x", "home", " — committed in abc1234 by @ana"),
        `  * [ ] Accept <!-- eyeshine:update:menu -->\r`,
        box(" ", "cart"),
      ].join("\n"),
    );
    expect(markUpdated(updated, "home", "again")).toBe(
      [
        "intro",
        box("x", "home", " — again"),
        `  * [ ] Accept <!-- eyeshine:update:menu -->\r`,
        box(" ", "cart"),
      ].join("\n"),
    );
    expect(markUpdated(updated, "home", null)).toBe(body);
    expect(markUpdated(body, "menu", "done")).toBe(
      [
        "intro",
        box(" ", "home"),
        `  * [x] Accept <!-- eyeshine:update:menu --> — done\r`,
        box(" ", "cart"),
      ].join("\n"),
    );
  });
});
