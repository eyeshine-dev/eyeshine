import { describe, expect, it } from "vitest";
import type { PrDecision } from "./metadata";
import {
  codeBlock,
  decisionFor,
  type PlanInput,
  planReview,
  replyFor,
  statusFromReview,
  UPDATE_UNAVAILABLE,
} from "./review-plan";

const H1 = "1".repeat(64);
const H2 = "2".repeat(64);
const H3 = "3".repeat(64);
const AT = "2026-12-14T15:00:00.000Z";
const reviewable = [
  { checkId: "home--page", evidenceHash: H1 },
  { checkId: "menu--page", evidenceHash: H2 },
  { checkId: "book--form", evidenceHash: H3 },
];
const d = (checkId: string, evidenceHash: string, action: PrDecision["action"]): PrDecision => ({
  checkId,
  action,
  by: "luis",
  at: "2026-12-14T14:00:00.000Z",
  evidenceHash,
});
const input = (command: PlanInput["command"], decisions: PrDecision[] = []): PlanInput => ({
  command,
  reviewable,
  decisions,
  by: "ana",
  at: AT,
});

describe("decisionFor", () => {
  it("returns the last approve/reject decision on the same evidence", () => {
    const target = { checkId: "home--page", evidenceHash: H1 };
    expect(decisionFor(target, [])).toBeUndefined();
    expect(decisionFor(target, [d("home--page", H2, "approve")])).toBeUndefined();
    expect(decisionFor(target, [d("home--page", H1, "update")])).toBeUndefined();
    const last = d("home--page", H1, "reject");
    expect(decisionFor(target, [d("home--page", H1, "approve"), last, d("home--page", H1, "update")])).toBe(
      last,
    );
  });
});

describe("planReview", () => {
  it("approves every pending check", () => {
    const plan = planReview(
      input({ action: "approve", checkIds: "all-pending" }, [d("menu--page", H2, "approve")]),
    );
    expect(plan).toEqual({
      ok: true,
      added: [
        { checkId: "home--page", action: "approve", by: "ana", at: AT, evidenceHash: H1 },
        { checkId: "book--form", action: "approve", by: "ana", at: AT, evidenceHash: H3 },
      ],
      summary: "Approved 2 check(s): `home--page`, `book--form`",
    });
  });

  it("rejects explicit checks, decided or not, with a reason", () => {
    const plan = planReview(
      input({ action: "reject", checkIds: ["menu--page", "home--page"], reason: "wrong price" }, [
        d("menu--page", H2, "approve"),
      ]),
    );
    expect(plan).toEqual({
      ok: true,
      added: [
        {
          checkId: "menu--page",
          action: "reject",
          by: "ana",
          at: AT,
          evidenceHash: H2,
          reason: "wrong price",
        },
        {
          checkId: "home--page",
          action: "reject",
          by: "ana",
          at: AT,
          evidenceHash: H1,
          reason: "wrong price",
        },
      ],
      summary: "Rejected 2 check(s): `menu--page`, `home--page`",
    });
  });

  it("refuses what cannot be done", () => {
    expect(planReview(input({ action: "update", checkIds: ["home--page"] }))).toEqual({
      ok: false,
      error: UPDATE_UNAVAILABLE,
    });
    const all = reviewable.map((r) => d(r.checkId, r.evidenceHash, "approve"));
    expect(planReview(input({ action: "approve", checkIds: "all-pending" }, all))).toEqual({
      ok: false,
      error: "Nothing is awaiting review.",
    });
    expect(planReview(input({ action: "approve", checkIds: ["home--page", "other", "x"] }))).toEqual({
      ok: false,
      error: 'Check "other" cannot be reviewed from this pull request.',
    });
  });
});

describe("statusFromReview", () => {
  it("follows the commit status rules", () => {
    expect(statusFromReview(reviewable, [d("home--page", H1, "approve")])).toEqual({
      state: "failure",
      description: "2 visual change(s) awaiting review",
      context: "eyeshine/review",
    });
    expect(
      statusFromReview(reviewable, [d("home--page", H1, "reject")], { targetUrl: "https://x/1" }),
    ).toEqual({
      state: "failure",
      description: "1 visual change(s) rejected",
      context: "eyeshine/review",
      target_url: "https://x/1",
    });
    const all = reviewable.map((r) => d(r.checkId, r.evidenceHash, "approve"));
    expect(statusFromReview(reviewable, all, { context: "visual" })).toEqual({
      state: "success",
      description: "3 AI-rescued change(s) reviewed",
      context: "visual",
    });
    expect(statusFromReview([], [])).toMatchObject({
      state: "success",
      description: "No visual changes need review",
    });
  });
});

describe("codeBlock / replyFor", () => {
  it("fences text so it cannot escape", () => {
    expect(codeBlock("plain")).toBe("```text\nplain\n```");
    expect(codeBlock("a ```` b ` c")).toBe("`````text\na ```` b ` c\n`````");
  });

  it("writes the bot reply", () => {
    const ok = planReview(input({ action: "approve", checkIds: ["home--page"] }));
    expect(replyFor("ana", ok)).toBe("@ana Approved 1 check(s): `home--page`");
    expect(replyFor("ana", ok, true)).toBe("@ana Approved 1 check(s): `home--page`\n\nReason recorded.");
    expect(replyFor("ana", { ok: false, error: 'Unknown command "@all![x](http://e)".' })).toBe(
      '@ana the command could not be applied:\n\n```text\nUnknown command "@all![x](http://e)".\n```',
    );
  });
});
