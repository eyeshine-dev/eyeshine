import { describe, expect, it } from "vitest";
import { createRunId, detectCi, isCi } from "./ci";

describe("detectCi", () => {
  it("returns undefined outside CI", () => {
    expect(detectCi({})).toBeUndefined();
    expect(detectCi({ CI: "false" })).toBeUndefined();
    expect(detectCi({ CI: "" })).toBeUndefined();
  });

  it("detects GitHub Actions pull requests", () => {
    expect(
      detectCi({
        GITHUB_ACTIONS: "true",
        CI: "true",
        GITHUB_SHA: "abc123",
        GITHUB_REF: "refs/pull/42/merge",
        GITHUB_HEAD_REF: "feature/cats",
        GITHUB_REF_NAME: "42/merge",
        GITHUB_SERVER_URL: "https://github.com",
        GITHUB_REPOSITORY: "eyeshine-dev/eyeshine",
        GITHUB_RUN_ID: "777",
      }),
    ).toEqual({
      provider: "github-actions",
      sha: "abc123",
      ref: "feature/cats",
      pr: 42,
      url: "https://github.com/eyeshine-dev/eyeshine/actions/runs/777",
    });
  });

  it("detects GitHub Actions pushes", () => {
    expect(
      detectCi({
        GITHUB_ACTIONS: "true",
        GITHUB_SHA: "def",
        GITHUB_REF: "refs/heads/main",
        GITHUB_REF_NAME: "main",
        GITHUB_HEAD_REF: "",
      }),
    ).toEqual({ provider: "github-actions", sha: "def", ref: "main" });
  });

  it("detects GitLab merge requests", () => {
    expect(
      detectCi({
        GITLAB_CI: "true",
        CI_COMMIT_SHA: "s1",
        CI_COMMIT_REF_NAME: "refs-name",
        CI_MERGE_REQUEST_SOURCE_BRANCH_NAME: "feat",
        CI_MERGE_REQUEST_IID: "7",
        CI_PIPELINE_URL: "https://gitlab.example/p/1",
      }),
    ).toEqual({ provider: "gitlab", sha: "s1", ref: "feat", pr: 7, url: "https://gitlab.example/p/1" });
  });

  it("detects Jenkins", () => {
    expect(
      detectCi({
        JENKINS_URL: "https://ci",
        GIT_COMMIT: "s2",
        BRANCH_NAME: "dev",
        CHANGE_ID: "15",
        BUILD_URL: "https://ci/1",
      }),
    ).toEqual({ provider: "jenkins", sha: "s2", ref: "dev", pr: 15, url: "https://ci/1" });
    expect(detectCi({ JENKINS_URL: "https://ci", GIT_BRANCH: "origin/x" })).toEqual({
      provider: "jenkins",
      ref: "origin/x",
    });
  });

  it("detects CircleCI", () => {
    expect(
      detectCi({
        CIRCLECI: "true",
        CIRCLE_SHA1: "s3",
        CIRCLE_BRANCH: "b",
        CIRCLE_PULL_REQUEST: "https://github.com/o/r/pull/99",
        CIRCLE_BUILD_URL: "https://circle/1",
      }),
    ).toEqual({ provider: "circleci", sha: "s3", ref: "b", pr: 99, url: "https://circle/1" });
  });

  it("detects Azure Pipelines", () => {
    expect(
      detectCi({
        TF_BUILD: "True",
        BUILD_SOURCEVERSION: "s4",
        BUILD_SOURCEBRANCHNAME: "main",
        SYSTEM_PULLREQUEST_PULLREQUESTID: "12",
      }),
    ).toEqual({ provider: "azure-pipelines", sha: "s4", ref: "main", pr: 12 });
  });

  it("falls back to a generic provider", () => {
    expect(detectCi({ CI: "true" })).toEqual({ provider: "generic" });
    expect(detectCi({ CI: "1" })).toEqual({ provider: "generic" });
    expect(detectCi({ CI: "TRUE" })).toEqual({ provider: "generic" });
  });

  it("ignores invalid PR numbers", () => {
    expect(detectCi({ GITLAB_CI: "true", CI_MERGE_REQUEST_IID: "abc" })).toEqual({ provider: "gitlab" });
    expect(detectCi({ JENKINS_URL: "x", CHANGE_ID: "0" })).toEqual({ provider: "jenkins" });
  });

  it("omits undetermined fields instead of setting them to undefined", () => {
    const info = detectCi({ GITHUB_ACTIONS: "true" });
    expect(info).toEqual({ provider: "github-actions" });
    expect(Object.keys(info ?? {})).toEqual(["provider"]);
  });
});

describe("isCi", () => {
  it("reflects detectCi", () => {
    expect(isCi({})).toBe(false);
    expect(isCi({ CI: "true" })).toBe(true);
    expect(isCi({ GITHUB_ACTIONS: "true" })).toBe(true);
  });
});

describe("createRunId", () => {
  it("formats a UTC timestamp and a hex suffix", () => {
    expect(createRunId(new Date("2026-12-14T09:30:05.123Z"), () => 0.25)).toBe("20261214-093005-4000");
    expect(createRunId(new Date("2026-01-02T03:04:05Z"), () => 0)).toBe("20260102-030405-0000");
    expect(createRunId(new Date("2026-01-02T03:04:05Z"), () => 0.99999)).toBe("20260102-030405-ffff");
  });

  it("produces sortable ids", () => {
    const a = createRunId(new Date("2026-12-14T09:59:59Z"), () => 0.9);
    const b = createRunId(new Date("2026-12-14T10:00:00Z"), () => 0.1);
    expect([b, a].sort()).toEqual([a, b]);
  });

  it("matches the documented pattern by default", () => {
    expect(createRunId()).toMatch(/^\d{8}-\d{6}-[0-9a-f]{4}$/);
  });
});
