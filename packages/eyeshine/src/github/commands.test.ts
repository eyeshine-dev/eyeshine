import { describe, expect, it } from "vitest";
import { parseReviewCommand } from "./commands";

describe("parseReviewCommand", () => {
  it("ignores comments without a command", () => {
    expect(parseReviewCommand("")).toBeNull();
    expect(parseReviewCommand("LGTM, thanks!\nsee /eyeshine approve in the docs")).toBeNull();
    expect(parseReviewCommand("/eyeshines approve")).toBeNull();
    expect(parseReviewCommand("> /eyeshine approve\nquoted")).toBeNull();
    expect(parseReviewCommand("```\n/eyeshine approve\n```")).toBeNull();
  });

  it("parses approvals of every pending review and of explicit checks", () => {
    expect(parseReviewCommand("/eyeshine approve")).toEqual({
      ok: true,
      command: { action: "approve", checkIds: "all-pending" },
    });
    expect(
      parseReviewCommand("Looks right.\n\n  /eyeshine   approve home--page\tmenu--page home--page  \nthanks"),
    ).toEqual({
      ok: true,
      command: { action: "approve", checkIds: ["home--page", "menu--page"] },
    });
    expect(parseReviewCommand("```js\nx\n```\n/eyeshine reject")).toEqual({
      ok: true,
      command: { action: "reject", checkIds: "all-pending" },
    });
  });

  it("reads the reason after --", () => {
    expect(parseReviewCommand("/eyeshine reject menu--page -- the price is  wrong")).toEqual({
      ok: true,
      command: { action: "reject", checkIds: ["menu--page"], reason: "the price is wrong" },
    });
    expect(parseReviewCommand("/eyeshine approve -- only anti-aliasing")).toEqual({
      ok: true,
      command: { action: "approve", checkIds: "all-pending", reason: "only anti-aliasing" },
    });
    expect(parseReviewCommand("/eyeshine update book--form --")).toEqual({
      ok: true,
      command: { action: "update", checkIds: ["book--form"] },
    });
  });

  it("reports invalid commands", () => {
    expect(parseReviewCommand("/eyeshine")).toEqual({
      ok: false,
      error: "Missing command. Use approve, reject, update or undo.",
    });
    expect(parseReviewCommand("/eyeshine merge")).toEqual({
      ok: false,
      error: 'Unknown command "merge". Use approve, reject, update or undo.',
    });
    expect(parseReviewCommand("/eyeshine update")).toEqual({
      ok: false,
      error: "update needs at least one check id",
    });
    expect(parseReviewCommand("/eyeshine approve ../etc")).toEqual({
      ok: false,
      error: 'Invalid check id "../etc"',
    });
    expect(parseReviewCommand("/eyeshine approve <script>")).toEqual({
      ok: false,
      error: 'Invalid check id "<script>"',
    });
    const many = Array.from({ length: 101 }, (_, i) => `c${i}`).join(" ");
    expect(parseReviewCommand(`/eyeshine approve ${many}`)).toEqual({
      ok: false,
      error: "Too many check ids (max 100)",
    });
    expect(parseReviewCommand(`/eyeshine approve ${many.replace("c100", "c0")}`)).toMatchObject({ ok: true });
  });
});
