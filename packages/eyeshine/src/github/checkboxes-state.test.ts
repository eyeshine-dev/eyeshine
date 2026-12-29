import { describe, expect, it } from "vitest";
import { newlyUnticked, setBoxes } from "./checkboxes";

const section = (id: string, approve = " ", reject = " ") =>
  [
    `**Review:** state <!-- eyeshine:state:${id} -->`,
    "",
    `- [${approve}] Approve <!-- eyeshine:approve:${id} -->`,
    `- [${reject}] Reject <!-- eyeshine:reject:${id} -->`,
  ].join("\n");

const body = (...parts: string[]) => ["## eyeshine", "", ...parts, "", "- [x] not ours"].join("\n");

describe("newlyUnticked", () => {
  it("reports boxes that were ticked before and are not anymore", () => {
    const before = body(section("a", "x"), section("b", " ", "x"), section("c", "x"));
    const after = body(section("a"), section("b", " ", "x"), section("c", "x", "x"));
    expect(newlyUnticked(before, after)).toEqual([{ action: "approve", checkId: "a" }]);
    expect(newlyUnticked(after, before)).toEqual([{ action: "reject", checkId: "c" }]);
    expect(newlyUnticked(before, before)).toEqual([]);
  });
});

describe("setBoxes", () => {
  it("mirrors the decision of one check", () => {
    const text = body(section("a", "x"), section("b"));
    expect(setBoxes(text, "a", "reject")).toBe(body(section("a", " ", "x"), section("b")));
    expect(setBoxes(text, "b", "approve")).toBe(body(section("a", "x"), section("b", "x")));
    expect(setBoxes(text, "a", null)).toBe(body(section("a"), section("b")));
    expect(setBoxes(text, "a", "approve")).toBe(text);
    expect(setBoxes(text, "zzz", "approve")).toBe(text);
    expect(setBoxes(text, "a", null).endsWith("- [x] not ours")).toBe(true);
    const crlf =
      "- [ ] Approve <!-- eyeshine:approve:x -->\r\n- [X] Reject <!-- eyeshine:reject:x -->\r\nend";
    expect(setBoxes(crlf, "x", "approve")).toBe(
      "- [x] Approve <!-- eyeshine:approve:x -->\r\n- [ ] Reject <!-- eyeshine:reject:x -->\r\nend",
    );
  });
});
