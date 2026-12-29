import { describe, expect, it } from "vitest";
import {
  decodeMetadata,
  encodeMetadata,
  ledgerOf,
  METADATA_PREFIX,
  mergeDecisions,
  type PrDecision,
  withMetadata,
} from "./metadata";

const d = (
  checkId: string,
  evidenceHash: string,
  action: PrDecision["action"] = "approve",
  by = "ana",
): PrDecision => ({
  checkId,
  action,
  by,
  at: "2026-12-14T12:00:00.000Z",
  evidenceHash,
});

describe("encode / decode", () => {
  it("round-trips decisions in an HTML comment", () => {
    const decisions = [
      d("home--page", "h1"),
      { ...d("menu--page", "h2", "reject"), reason: "price -- wrong <b>" },
    ];
    const comment = encodeMetadata(decisions);
    expect(comment.startsWith(METADATA_PREFIX)).toBe(true);
    expect(comment.endsWith(" -->")).toBe(true);
    expect(comment).toMatch(/^<!-- eyeshine:decisions [A-Za-z0-9_-]+ -->$/);
    expect(decodeMetadata(`## eyeshine\n\ntext\n\n${comment}\n`)).toEqual(decisions);
    expect(encodeMetadata([])).toBe(
      `${METADATA_PREFIX}${Buffer.from('{"version":1,"decisions":[]}').toString("base64url")} -->`,
    );
  });

  it("uses the last metadata block and ignores invalid ones", () => {
    const old = encodeMetadata([d("a", "1")]);
    const fresh = encodeMetadata([d("b", "2")]);
    expect(decodeMetadata(`${old}\n${fresh}`)).toEqual([d("b", "2")]);
    expect(decodeMetadata("no metadata")).toEqual([]);
    expect(decodeMetadata(`${METADATA_PREFIX}!!!notbase64 -->`)).toEqual([]);
    const wrong = Buffer.from(JSON.stringify({ version: 2, decisions: [] })).toString("base64url");
    expect(decodeMetadata(`${METADATA_PREFIX}${wrong} -->`)).toEqual([]);
    const unsafe = Buffer.from(JSON.stringify({ version: 1, decisions: [{ checkId: "x" }] })).toString(
      "base64url",
    );
    expect(decodeMetadata(`${METADATA_PREFIX}${unsafe} -->`)).toEqual([]);
  });
});

describe("mergeDecisions", () => {
  it("replaces decisions on the same evidence and keeps the rest", () => {
    const existing = [d("a", "1"), d("b", "2"), d("a", "0")];
    const added = [d("a", "1", "reject", "luis"), d("c", "3"), d("c", "3", "update")];
    const merged = mergeDecisions(existing, added);
    expect(merged.map((x) => [x.checkId, x.evidenceHash, x.action])).toEqual([
      ["b", "2", "approve"],
      ["a", "0", "approve"],
      ["a", "1", "reject"],
      ["c", "3", "update"],
    ]);
    expect(existing).toHaveLength(3);
  });
});

describe("withMetadata / ledgerOf", () => {
  it("replaces the metadata block of a comment", () => {
    const first = withMetadata("## eyeshine\n\nsummary\n", [d("a", "1")]);
    expect(first).toBe(`## eyeshine\n\nsummary\n\n${encodeMetadata([d("a", "1")])}`);
    const second = withMetadata(`${first}\n`, [d("b", "2")]);
    expect(second).toBe(`## eyeshine\n\nsummary\n\n${encodeMetadata([d("b", "2")])}`);
    expect(second.split(METADATA_PREFIX)).toHaveLength(2);
    expect(withMetadata("", [])).toBe(encodeMetadata([]));
    expect(withMetadata(`${encodeMetadata([d("a", "1")])}\n`, [])).toBe(encodeMetadata([]));
  });

  it("builds a ledger", () => {
    expect(ledgerOf([d("a", "1")])).toEqual({ version: 1, decisions: [d("a", "1")] });
  });
});
