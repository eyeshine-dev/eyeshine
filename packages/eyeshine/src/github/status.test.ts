import { describe, expect, it } from "vitest";
import type { GitHubContext } from "../cli/github";
import type { CheckResult, RunManifest } from "../core/schema/manifest";
import { postCommitStatus, reviewStatus } from "./status";

const decided = (id: string, action: "approve" | "reject" | "update"): CheckResult => ({
  id,
  name: id,
  test: { title: id, titlePath: [id] },
  fingerprint: "fp",
  status: "ai-rescued",
  baseline: { source: "exact" },
  artifacts: {},
  regions: [],
  clusters: [],
  review: {
    required: true,
    evidenceHash: "h",
    decision: { action, by: "ana", at: "2026-12-14T12:00:00.000Z", evidenceHash: "h" },
  },
  durationMs: 1,
});

function manifest(checks: CheckResult[], summary: Partial<RunManifest["summary"]> = {}): RunManifest {
  return {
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
      ...summary,
    },
  };
}

describe("reviewStatus", () => {
  it("is red while changes await review or were rejected", () => {
    expect(reviewStatus(manifest([], { aiRescued: 2, pendingReview: 2 }))).toEqual({
      state: "failure",
      description: "2 visual change(s) awaiting review",
      context: "eyeshine/review",
    });
    const rejected = manifest([decided("a", "reject"), decided("b", "approve")], {
      aiRescued: 3,
      pendingReview: 1,
    });
    expect(reviewStatus(rejected, { targetUrl: "https://ci/run/1" })).toEqual({
      state: "failure",
      description: "1 visual change(s) rejected",
      context: "eyeshine/review",
      target_url: "https://ci/run/1",
    });
  });

  it("is green when everything was reviewed or nothing needs review", () => {
    expect(reviewStatus(manifest([decided("a", "approve")], { aiRescued: 1, failed: 3 }))).toMatchObject({
      state: "success",
      description: "1 AI-rescued change(s) reviewed",
    });
    expect(reviewStatus(manifest([], { passed: 5, failed: 1 }), { context: "visual/review" })).toEqual({
      state: "success",
      description: "No visual changes need review",
      context: "visual/review",
    });
  });
});

describe("postCommitStatus", () => {
  const ctx: GitHubContext = {
    token: "t",
    repository: "acme/shop",
    apiUrl: "https://api.github.com",
    pullRequest: 1,
  };
  const status = { state: "success" as const, description: "ok", context: "eyeshine/review" };

  it("posts the status for the commit", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fn = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), ...(init ? { init } : {}) });
      return new Response("{}", { status: 201 });
    }) as typeof fetch;
    await postCommitStatus(ctx, "a1b2c3d4e5f6", status, fn);
    expect(calls[0]?.url).toBe("https://api.github.com/repos/acme/shop/statuses/a1b2c3d4e5f6");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual(status);
    const headers = new Headers(calls[0]?.init?.headers);
    expect(headers.get("authorization")).toBe("Bearer t");
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("accept")).toBe("application/vnd.github+json");
  });

  it("validates the sha and reports API errors", async () => {
    const fn = (async () => new Response("Validation Failed", { status: 422 })) as unknown as typeof fetch;
    await expect(postCommitStatus(ctx, "main", status, fn)).rejects.toThrow(TypeError);
    await expect(postCommitStatus(ctx, "a1b2c3d", status, fn)).rejects.toThrow(
      "GitHub API POST /repos/acme/shop/statuses/a1b2c3d: HTTP 422 Validation Failed",
    );
  });
});

describe("description length", () => {
  it("cuts long descriptions to GitHub's limit", () => {
    const s = reviewStatus(manifest([], { aiRescued: 1, pendingReview: 1 }), { context: "x" });
    expect(s.description.length).toBeLessThanOrEqual(140);
  });
});
