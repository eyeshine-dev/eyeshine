import { describe, expect, it } from "vitest";
import type { CheckResult, RunManifest } from "../core/schema/manifest";
import {
  decodeReviewable,
  encodeReviewable,
  REVIEWABLE_PREFIX,
  type ReviewableBlock,
  type ReviewableEntry,
  reviewableFrom,
  withReviewable,
} from "./reviewable";

const H1 = "a".repeat(64);
const H2 = "b".repeat(64);
const SHA = "0123456789abcdef0123456789abcdef01234567";

function check(id: string, status: CheckResult["status"], review?: CheckResult["review"]): CheckResult {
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
    ...(review ? { review } : {}),
    durationMs: 1,
  };
}

const manifest = (checks: CheckResult[]): RunManifest => ({
  schemaVersion: 1,
  tool: { name: "eyeshine", version: "0.0.0" },
  run: { id: "r1", runner: "playwright", startedAt: "2026-12-14T10:00:00.000Z" },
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
});

const encoded = (value: unknown) =>
  `${REVIEWABLE_PREFIX}${Buffer.from(JSON.stringify(value)).toString("base64url")} -->`;

describe("reviewableFrom", () => {
  it("lists AI-rescued checks that require review, decided or not", () => {
    const decided = {
      action: "approve" as const,
      by: "ana",
      at: "2026-12-14T12:00:00.000Z",
      evidenceHash: H2,
    };
    const m = manifest([
      check("a", "ai-rescued", { required: true, evidenceHash: H1 }),
      check("b", "failed"),
      check("c", "ai-rescued", { required: true, evidenceHash: H2, decision: decided }),
      check("d", "ai-rescued", { required: false, evidenceHash: H1 }),
      check("e", "ai-rescued"),
    ]);
    expect(reviewableFrom(m)).toEqual([
      { checkId: "a", evidenceHash: H1 },
      { checkId: "c", evidenceHash: H2 },
    ]);
  });
});

describe("encode / decode", () => {
  const block: ReviewableBlock = {
    sha: SHA,
    entries: [
      { checkId: "home--page", evidenceHash: H1 },
      { checkId: "menu--page", evidenceHash: H2 },
    ],
  };

  it("round-trips through an HTML comment", () => {
    expect(encodeReviewable(block)).toBe(encoded({ version: 1, sha: SHA, entries: block.entries }));
    expect(decodeReviewable(`## eyeshine\n\n${encodeReviewable(block)}\n`)).toEqual(block);
    const extra = { checkId: "x", evidenceHash: H1, note: "y" } as ReviewableEntry;
    expect(decodeReviewable(encodeReviewable({ sha: SHA, entries: [extra] }))).toEqual({
      sha: SHA,
      entries: [{ checkId: "x", evidenceHash: H1 }],
    });
  });

  it("uses the last block and rejects anything invalid", () => {
    const older = encodeReviewable({ sha: "f".repeat(40), entries: [] });
    expect(decodeReviewable(`${older}\n${encodeReviewable(block)}`)).toEqual(block);
    expect(decodeReviewable("nothing here")).toBeNull();
    expect(decodeReviewable(`${REVIEWABLE_PREFIX}abc+/= -->`)).toBeNull();
    expect(
      decodeReviewable(`${REVIEWABLE_PREFIX}${Buffer.from("{nope").toString("base64url")} -->`),
    ).toBeNull();
    expect(
      decodeReviewable(encoded({ version: 1, sha: SHA, entries: [{ checkId: "a", evidenceHash: "short" }] })),
    ).toBeNull();
    expect(decodeReviewable(encoded({ version: 1, sha: "main", entries: [] }))).toBeNull();
    expect(decodeReviewable(encoded({ version: 2, sha: SHA, entries: [] }))).toBeNull();
    expect(
      decodeReviewable(
        encoded({ version: 1, sha: SHA, entries: [{ checkId: "a", evidenceHash: H1, x: 1 }] }),
      ),
    ).toBeNull();
  });
});

describe("withReviewable", () => {
  it("replaces its own block and keeps the others", () => {
    const decisions = "<!-- eyeshine:decisions eyJ2IjoxfQ -->";
    const a: ReviewableBlock = { sha: SHA, entries: [{ checkId: "a", evidenceHash: H1 }] };
    const empty: ReviewableBlock = { sha: SHA, entries: [] };
    const one = withReviewable(`## eyeshine\n\n${decisions}\n`, a);
    expect(one).toBe(`## eyeshine\n\n${decisions}\n\n${encodeReviewable(a)}`);
    const two = withReviewable(`${one}\r\n`, empty);
    expect(two).toBe(`## eyeshine\n\n${decisions}\n\n${encodeReviewable(empty)}`);
    expect(two.split(REVIEWABLE_PREFIX)).toHaveLength(2);
    expect(withReviewable(`${encodeReviewable(empty)}\n`, empty)).toBe(encodeReviewable(empty));
  });
});
