import { describe, expect, it } from "vitest";
import { isForkPullRequest, parseCommentEvent, pullRequestHeadSha, runUrlFromEnv } from "./event";

const SHA = "0123456789abcdef0123456789abcdef01234567";

describe("pullRequestHeadSha", () => {
  it("reads the head commit of pull request events", () => {
    expect(pullRequestHeadSha({ pull_request: { head: { sha: SHA } } })).toBe(SHA);
    expect(pullRequestHeadSha({ pull_request: { head: { sha: "f".repeat(64) } } })).toBe("f".repeat(64));
  });

  it("returns null for anything else", () => {
    for (const event of [
      null,
      "x",
      [],
      {},
      { pull_request: null },
      { pull_request: { head: null } },
      { pull_request: { head: { sha: 42 } } },
      { pull_request: { head: { sha: SHA.toUpperCase() } } },
      { pull_request: { head: { sha: `${SHA}0` } } },
      { pull_request: { head: { sha: "main" } } },
    ]) {
      expect(pullRequestHeadSha(event)).toBeNull();
    }
  });
});

describe("parseCommentEvent", () => {
  const event = {
    action: "created",
    issue: { number: 7, pull_request: { url: "https://api.github.com/repos/acme/shop/pulls/7" } },
    comment: { id: 123, body: "/eyeshine approve", user: { login: "ana", type: "User" } },
  };

  it("extracts the comment of a pull request", () => {
    expect(parseCommentEvent(event)).toEqual({
      ok: true,
      comment: {
        commentId: 123,
        body: "/eyeshine approve",
        commenter: "ana",
        commenterType: "User",
        prNumber: 7,
      },
    });
    const noType = { ...event, comment: { ...event.comment, user: { login: "ana" } } };
    expect(parseCommentEvent(noType)).toMatchObject({ ok: true, comment: { commenterType: "" } });
  });

  it("explains why a payload is ignored", () => {
    expect(parseCommentEvent({ ...event, action: "edited" })).toEqual({
      ok: false,
      reason: 'Ignoring comment action "edited"',
    });
    expect(parseCommentEvent({ ...event, action: undefined })).toEqual({
      ok: false,
      reason: 'Ignoring comment action "undefined"',
    });
    expect(parseCommentEvent({ ...event, issue: { number: 7 } })).toEqual({
      ok: false,
      reason: "Not a pull request comment",
    });
    expect(parseCommentEvent({ ...event, issue: { number: 7, pull_request: null } })).toEqual({
      ok: false,
      reason: "Not a pull request comment",
    });
    const malformed = { ok: false, reason: "Malformed issue_comment payload" };
    expect(parseCommentEvent({ ...event, issue: { ...event.issue, number: "7" } })).toEqual(malformed);
    expect(parseCommentEvent({ ...event, issue: { ...event.issue, number: 0 } })).toEqual(malformed);
    expect(parseCommentEvent({ ...event, comment: { ...event.comment, id: 1.5 } })).toEqual(malformed);
    expect(parseCommentEvent({ ...event, comment: { ...event.comment, body: null } })).toEqual(malformed);
    expect(parseCommentEvent({ ...event, comment: { ...event.comment, user: { login: "" } } })).toEqual(
      malformed,
    );
    expect(parseCommentEvent({ ...event, comment: { ...event.comment, user: null } })).toEqual(malformed);
    expect(parseCommentEvent(null)).toEqual({ ok: false, reason: 'Ignoring comment action "undefined"' });
  });
});

describe("runUrlFromEnv", () => {
  it("links the workflow run", () => {
    const env = {
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_REPOSITORY: "acme/shop",
      GITHUB_RUN_ID: "42",
    };
    expect(runUrlFromEnv(env)).toBe("https://github.com/acme/shop/actions/runs/42");
    expect(runUrlFromEnv({ ...env, GITHUB_RUN_ID: "4x" })).toBeUndefined();
    expect(runUrlFromEnv({ ...env, GITHUB_SERVER_URL: "" })).toBeUndefined();
    expect(runUrlFromEnv({})).toBeUndefined();
  });
});

describe("isForkPullRequest", () => {
  const event = (head: unknown, base: unknown = { repo: { full_name: "acme/shop" } }) => ({
    pull_request: { number: 7, head, base },
  });

  it("compares the head and base repositories", () => {
    expect(isForkPullRequest(event({ repo: { full_name: "eve/shop" } }))).toBe(true);
    expect(isForkPullRequest(event({ repo: { full_name: "Acme/Shop" } }))).toBe(false);
  });

  it("treats a deleted head repository as a fork", () => {
    expect(isForkPullRequest(event({ repo: null }))).toBe(true);
  });

  it("is false for other events and incomplete payloads", () => {
    expect(isForkPullRequest(event({ repo: { full_name: "eve/shop" } }, {}))).toBe(false);
    expect(isForkPullRequest({ pull_request: { number: 7 } })).toBe(false);
    expect(isForkPullRequest({ issue: { number: 7, pull_request: {} } })).toBe(false);
    expect(isForkPullRequest(null)).toBe(false);
  });
});
