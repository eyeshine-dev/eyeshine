import { describe, expect, it } from "vitest";
import { newlyTicked, setReviewState, tickedBoxes, untickBoxes } from "./checkboxes";

const section = (id: string, approve = " ", reject = " ") =>
  [
    `**Review:** ⏳ awaiting review <!-- eyeshine:state:${id} -->`,
    "",
    `- [${approve}] Approve <!-- eyeshine:approve:${id} -->`,
    `- [${reject}] Reject <!-- eyeshine:reject:${id} -->`,
  ].join("\n");

const body = (...parts: string[]) => ["## eyeshine", "", ...parts, "", "- [x] not ours"].join("\n");

describe("tickedBoxes", () => {
  it("finds ticked review boxes only", () => {
    const text = body(
      section("home--page", "x"),
      section("menu--page", " ", "X"),
      "  * [x] Approve <!-- eyeshine:approve:a.b_c -->  ",
    );
    expect(tickedBoxes(text)).toEqual([
      { action: "approve", checkId: "home--page" },
      { action: "reject", checkId: "menu--page" },
      { action: "approve", checkId: "a.b_c" },
    ]);
    expect(tickedBoxes(body(section("home--page")))).toEqual([]);
    expect(
      tickedBoxes("- [x] Approve <!-- eyeshine:approve:bad id -->\n- [x] Approve <!-- eyeshine:merge:x -->"),
    ).toEqual([]);
    expect(tickedBoxes("text - [x] Approve <!-- eyeshine:approve:x -->")).toEqual([]);
    const crlf = "- [x] Approve <!-- eyeshine:approve:x -->\r\n- [x] Approve <!-- eyeshine:approve:x -->\r\n";
    expect(tickedBoxes(crlf)).toEqual([{ action: "approve", checkId: "x" }]);
  });
});

describe("newlyTicked", () => {
  it("reports only the boxes ticked in this edit", () => {
    const before = body(section("a", "x"), section("b"), section("c"), section("d"));
    const after = body(section("a", "x"), section("b", " ", "x"), section("c", "x", "x"), section("d", "x"));
    expect(newlyTicked(before, after)).toEqual({ approve: ["d"], reject: ["b"], conflicts: ["c"] });
    expect(newlyTicked(after, before)).toEqual({ approve: [], reject: [], conflicts: [] });
  });
});

describe("untickBoxes", () => {
  it("unticks all review boxes or some of them", () => {
    const ticked = body(section("a", "x"), section("b", " ", "X"));
    expect(untickBoxes(ticked)).toBe(body(section("a"), section("b")));
    expect(untickBoxes(ticked, ["b"])).toBe(body(section("a", "x"), section("b")));
    expect(untickBoxes(ticked).endsWith("- [x] not ours")).toBe(true);
    const crlf = "- [x] Approve <!-- eyeshine:approve:x -->\r\nnext";
    expect(untickBoxes(crlf)).toBe("- [ ] Approve <!-- eyeshine:approve:x -->\r\nnext");
  });
});

describe("setReviewState", () => {
  it("replaces the state line of one check", () => {
    const text = body(section("a"), section("b"));
    const next = setReviewState(text, "b", "✅ approved by `ana` $& $1");
    expect(next).toContain("**Review:** ✅ approved by `ana` $& $1 <!-- eyeshine:state:b -->");
    expect(next).toContain("**Review:** ⏳ awaiting review <!-- eyeshine:state:a -->");
    expect(setReviewState(text, "zzz", "x")).toBe(text);
    expect(setReviewState(text, "a.", "x")).toBe(text);
  });
});
