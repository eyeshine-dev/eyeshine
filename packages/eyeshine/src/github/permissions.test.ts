import { describe, expect, it } from "vitest";
import type { GitHubContext } from "../cli/github";
import { canReview, fetchPermission, type ReviewerContext } from "./permissions";

const base: ReviewerContext = {
  commenter: "ana",
  permission: "write",
  prAuthor: "luis",
  allowSelfApproval: false,
  action: "approve",
};

describe("canReview", () => {
  it("lets maintainers and writers decide", () => {
    for (const permission of ["admin", "maintain", "write"] as const)
      expect(canReview({ ...base, permission })).toEqual({ ok: true });
  });

  it("refuses bots, readers and self-approval", () => {
    expect(canReview({ ...base, commenter: "renovate[BOT]", permission: "admin" })).toEqual({
      ok: false,
      reason: "Bots cannot review visual changes",
    });
    expect(canReview({ ...base, permission: "triage" })).toEqual({
      ok: false,
      reason: "@ana needs write access to review visual changes (has triage)",
    });
    expect(canReview({ ...base, permission: "none" })).toMatchObject({ ok: false });
    expect(canReview({ ...base, commenter: "Luis" })).toEqual({
      ok: false,
      reason: "Pull request authors cannot approve their own visual changes",
    });
    expect(canReview({ ...base, commenter: "luis", allowSelfApproval: true })).toEqual({ ok: true });
    expect(canReview({ ...base, commenter: "luis", action: "reject" })).toEqual({ ok: true });
    expect(canReview({ ...base, commenter: "luis", action: "update" })).toEqual({ ok: true });
  });
});

describe("fetchPermission", () => {
  const ctx: GitHubContext = {
    token: "t",
    repository: "acme/shop",
    apiUrl: "https://api.github.com",
    pullRequest: 1,
  };
  function fake(status: number, body: unknown) {
    const calls: Array<{ url: string; headers: Headers }> = [];
    const fn = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), headers: new Headers(init?.headers) });
      return new Response(JSON.stringify(body), { status });
    }) as typeof fetch;
    return { fn, calls };
  }

  it("prefers role_name and falls back to permission", async () => {
    const a = fake(200, { permission: "write", role_name: "maintain" });
    expect(await fetchPermission(ctx, "ana b", a.fn)).toBe("maintain");
    expect(a.calls[0]?.url).toBe("https://api.github.com/repos/acme/shop/collaborators/ana%20b/permission");
    expect(a.calls[0]?.headers.get("authorization")).toBe("Bearer t");
    expect(a.calls[0]?.headers.get("x-github-api-version")).toBe("2022-11-28");
    expect(
      await fetchPermission(ctx, "x", fake(200, { permission: "read", role_name: "custom-role" }).fn),
    ).toBe("read");
    expect(await fetchPermission(ctx, "x", fake(200, { permission: "weird" }).fn)).toBe("none");
    expect(await fetchPermission(ctx, "x", fake(404, { message: "Not Found" }).fn)).toBe("none");
  });

  it("reports API errors", async () => {
    await expect(fetchPermission(ctx, "x", fake(500, {}).fn)).rejects.toThrow(
      "GitHub API GET /repos/acme/shop/collaborators/x/permission: HTTP 500",
    );
  });
});
