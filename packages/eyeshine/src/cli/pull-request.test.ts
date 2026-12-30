import { describe, expect, it } from "vitest";
import { findPullRequest, parseRemote, pullRequestContext, type Run } from "./pull-request";

const remotes =
  (urls: Record<string, string>): Run =>
  (command, args) =>
    command === "git" ? (urls[args[2] ?? ""] ?? null) : null;

describe("parseRemote", () => {
  it.each([
    ["https://github.com/whisker/cafe.git", "github.com", "whisker/cafe"],
    ["https://github.com/whisker/cafe", "github.com", "whisker/cafe"],
    ["https://ana:secret@github.com/whisker/cafe.js.git", "github.com", "whisker/cafe.js"],
    ["git@github.com:whisker/cafe.git", "github.com", "whisker/cafe"],
    ["git@github-work:whisker/cafe.git", "github.com", "whisker/cafe"],
    ["ssh://git@ssh.github.com:443/whisker/cafe.git", "github.com", "whisker/cafe"],
    ["ssh://git@git.example.com/whisker/cafe", "git.example.com", "whisker/cafe"],
  ])("%s", (url, host, repository) => {
    expect(parseRemote(url)).toEqual({ host, repository });
  });

  it("does not guess with other addresses", () => {
    for (const url of ["/srv/git/cafe.git", "https://gitlab.com/group/sub/cafe.git", ""])
      expect(parseRemote(url)).toBeNull();
  });
});

describe("findPullRequest", () => {
  it("takes the address from the browser, whatever the folder is", () => {
    const found = { host: "github.com", repository: "whisker/cafe", number: 7 };
    expect(findPullRequest("https://github.com/whisker/cafe/pull/7", {}, () => null)).toEqual(found);
    expect(findPullRequest("https://github.com/whisker/cafe/pull/7/files#diff-1", {}, () => null)).toEqual(
      found,
    );
  });

  it("looks for a number in GH_REPO, then in upstream, then in origin", () => {
    const run = remotes({
      upstream: "https://github.com/whisker/cafe.git",
      origin: "git@github.com:ana/cafe.git",
    });
    expect(findPullRequest("7", {}, run).repository).toBe("whisker/cafe");
    expect(findPullRequest("#7", {}, remotes({ origin: "git@github.com:ana/cafe.git" }))).toEqual({
      host: "github.com",
      repository: "ana/cafe",
      number: 7,
    });
    expect(findPullRequest("7", { GH_REPO: "git.example.com/o/r" }, run)).toEqual({
      host: "git.example.com",
      repository: "o/r",
      number: 7,
    });
  });

  it("explains what it needs", () => {
    expect(() => findPullRequest("seven", {}, () => null)).toThrow(TypeError);
    expect(() => findPullRequest("0", {}, () => null)).toThrow(TypeError);
    expect(() => findPullRequest("7", {}, () => null)).toThrow("Pass the address of the pull request");
  });
});

describe("pullRequestContext", () => {
  const cafe = { host: "github.com", repository: "whisker/cafe", number: 7 };
  const gh: Run = (command, args) => (command === "gh" ? `session of ${args.at(-1)}` : null);

  it("uses the variables of gh, else its session", () => {
    expect(pullRequestContext(cafe, { GH_TOKEN: "a", GITHUB_TOKEN: "b" }, gh)).toEqual({
      token: "a",
      repository: "whisker/cafe",
      apiUrl: "https://api.github.com",
      pullRequest: 7,
    });
    expect(pullRequestContext(cafe, {}, gh).token).toBe("session of github.com");
  });

  it("never sends the token of github.com to another host", () => {
    const other = { ...cafe, host: "git.example.com" };
    const env = { GH_TOKEN: "a", GITHUB_TOKEN: "b" };
    expect(() => pullRequestContext(other, env, () => null)).toThrow(
      "gh auth login --hostname git.example.com",
    );
    expect(pullRequestContext(other, env, gh)).toMatchObject({
      token: "session of git.example.com",
      apiUrl: "https://git.example.com/api/v3",
    });
    expect(
      pullRequestContext({ ...cafe, host: "acme.ghe.com" }, { GH_ENTERPRISE_TOKEN: "e" }, gh),
    ).toMatchObject({
      token: "e",
      apiUrl: "https://api.acme.ghe.com",
    });
  });

  it("says how to sign in, and the way without signing in", () => {
    expect(() => pullRequestContext(cafe, {}, () => null)).toThrow(/gh auth login.*--from/);
  });
});
