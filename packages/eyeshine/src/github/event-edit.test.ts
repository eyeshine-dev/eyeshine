import { describe, expect, it } from "vitest";
import { parseCommentEditEvent } from "./event";

const event = {
  action: "edited",
  changes: { body: { from: "- [ ] Approve <!-- eyeshine:approve:a -->" } },
  issue: { number: 7, pull_request: { url: "u" } },
  comment: {
    id: 55,
    body: "- [x] Approve <!-- eyeshine:approve:a -->",
    user: { login: "github-actions[bot]", type: "Bot" },
  },
  sender: { login: "ana", type: "User" },
};

describe("parseCommentEditEvent", () => {
  it("extracts the edit, its author and its editor", () => {
    expect(parseCommentEditEvent(event)).toEqual({
      ok: true,
      edit: {
        commentId: 55,
        body: "- [x] Approve <!-- eyeshine:approve:a -->",
        previousBody: "- [ ] Approve <!-- eyeshine:approve:a -->",
        author: "github-actions[bot]",
        editor: "ana",
        editorType: "User",
        prNumber: 7,
      },
    });
    expect(parseCommentEditEvent({ ...event, sender: { login: "ana" } })).toMatchObject({
      ok: true,
      edit: { editorType: "" },
    });
  });

  it("explains why an event is ignored", () => {
    expect(parseCommentEditEvent({ ...event, action: "created" })).toEqual({
      ok: false,
      reason: 'Ignoring comment action "created"',
    });
    expect(parseCommentEditEvent(null)).toEqual({ ok: false, reason: 'Ignoring comment action "undefined"' });
    expect(parseCommentEditEvent({ ...event, issue: { number: 7 } })).toEqual({
      ok: false,
      reason: "Not a pull request comment",
    });
    expect(parseCommentEditEvent({ ...event, changes: {} })).toEqual({
      ok: false,
      reason: "The edit did not change the body",
    });
    expect(parseCommentEditEvent({ ...event, changes: { body: { from: 1 } } })).toEqual({
      ok: false,
      reason: "The edit did not change the body",
    });
    const malformed = { ok: false, reason: "Malformed issue_comment payload" };
    expect(parseCommentEditEvent({ ...event, sender: { login: "" } })).toEqual(malformed);
    expect(parseCommentEditEvent({ ...event, sender: null })).toEqual(malformed);
    expect(parseCommentEditEvent({ ...event, comment: { ...event.comment, user: {} } })).toEqual(malformed);
    expect(parseCommentEditEvent({ ...event, comment: { ...event.comment, id: -1 } })).toEqual(malformed);
    expect(parseCommentEditEvent({ ...event, issue: { number: 7.5, pull_request: {} } })).toEqual(malformed);
  });
});
