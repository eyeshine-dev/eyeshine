import { describe, expect, it } from "vitest";
import type { RunManifest } from "../core/schema/manifest";
import type { PullRequestBranch } from "./git";
import {
  decodeUpdatable,
  encodeUpdatable,
  planUpdate,
  UPDATABLE_PREFIX,
  type UpdatableBlock,
  updatableFrom,
  withUpdatable,
} from "./updatable";

const SHA = "a".repeat(40);
const IMG = "b".repeat(40);

const check = (id: string, status: string, fingerprint = "chromium-1280x800@1x-linux") => ({
  id,
  name: id,
  test: { title: id, titlePath: [id], file: "e2e/x.spec.ts", project: "chromium", retry: 0 },
  fingerprint,
  status,
  baseline: { source: "exact" },
  artifacts: { actual: `${id}/actual.png` },
  regions: [],
  clusters: [],
  durationMs: 1,
});

const manifest = {
  schemaVersion: 1,
  tool: { name: "eyeshine", version: "0.0.0" },
  run: {
    id: "r1",
    runner: "playwright",
    startedAt: "2026-12-14T10:00:00.000Z",
    finishedAt: "2026-12-14T10:00:01.000Z",
  },
  checks: [
    check("home", "failed"),
    check("menu", "passed"),
    check("promo", "ai-rejected"),
    check("cart", "ai-rescued"),
    check("fresh", "new"),
    check("broken", "error"),
    check("no-image", "failed"),
    check("odd", "failed", "fp with space"),
  ],
  summary: {
    total: 8,
    passed: 1,
    failed: 3,
    new: 1,
    aiRescued: 1,
    aiRejected: 1,
    error: 1,
    pendingReview: 0,
  },
} as unknown as RunManifest;

const image = (id: string) => ({ commit: IMG, path: `pr-7/r1/${id}/actual.png` });
const images = Object.fromEntries(
  ["home", "menu", "promo", "cart", "fresh", "broken", "odd"].map((id) => [id, image(id)]),
);

describe("updatableFrom", () => {
  it("lists the non-passed checks with an uploaded capture and a safe baseline path", () => {
    expect(updatableFrom(manifest, "apps/demo/eyeshine/baselines", images)).toEqual([
      {
        checkId: "home",
        status: "failed",
        baselinePath: "apps/demo/eyeshine/baselines/chromium-1280x800@1x-linux/home.png",
        actual: image("home"),
      },
      {
        checkId: "promo",
        status: "ai-rejected",
        baselinePath: "apps/demo/eyeshine/baselines/chromium-1280x800@1x-linux/promo.png",
        actual: image("promo"),
      },
      {
        checkId: "cart",
        status: "ai-rescued",
        baselinePath: "apps/demo/eyeshine/baselines/chromium-1280x800@1x-linux/cart.png",
        actual: image("cart"),
      },
      {
        checkId: "fresh",
        status: "new",
        baselinePath: "apps/demo/eyeshine/baselines/chromium-1280x800@1x-linux/fresh.png",
        actual: image("fresh"),
      },
    ]);
    expect(updatableFrom(manifest, ".github/eyeshine", images)).toEqual([]);
  });

  it("commits the baseline that the projects of a check share", () => {
    const mobile = { ...check("home.mobile", "failed"), variant: "mobile" };
    const [entry] = updatableFrom({ ...manifest, checks: [mobile] } as unknown as RunManifest, "b", {
      "home.mobile": image("home.mobile"),
    });
    expect(entry).toMatchObject({
      checkId: "home.mobile",
      baselinePath: "b/chromium-1280x800@1x-linux/home.png",
    });
  });
});

describe("updatable block", () => {
  const block: UpdatableBlock = {
    sha: SHA,
    entries: [
      {
        checkId: "home",
        status: "failed",
        baselinePath: "eyeshine/baselines/fp/home.png",
        actual: image("home"),
      },
    ],
  };

  it("round-trips and keeps only the last block", () => {
    const encoded = encodeUpdatable(block);
    expect(encoded.startsWith(UPDATABLE_PREFIX)).toBe(true);
    expect(encoded.endsWith(" -->")).toBe(true);
    const payload = JSON.parse(
      Buffer.from(encoded.slice(UPDATABLE_PREFIX.length, -4), "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    expect(JSON.stringify(payload)).toBe(
      JSON.stringify({
        version: 1,
        sha: SHA,
        entries: [
          {
            checkId: "home",
            status: "failed",
            baselinePath: "eyeshine/baselines/fp/home.png",
            actual: { commit: IMG, path: "pr-7/r1/home/actual.png" },
          },
        ],
      }),
    );
    expect(decodeUpdatable(`text\n${encoded}`)).toEqual(block);
    const older = encodeUpdatable({ sha: "c".repeat(40), entries: [] });
    expect(decodeUpdatable(`${older}\n${encoded}`)).toEqual(block);
    const replaced = withUpdatable(`intro\n${older}\n<!-- eyeshine:decisions x -->\n`, block);
    expect(replaced).toBe(`intro\n<!-- eyeshine:decisions x -->\n\n${encoded}`);
    expect(withUpdatable("", block)).toBe(encoded);
  });

  it("rejects payloads that could write anywhere", () => {
    const forge = (entry: Record<string, unknown>) =>
      `${UPDATABLE_PREFIX}${Buffer.from(JSON.stringify({ version: 1, sha: SHA, entries: [entry] })).toString("base64url")} -->`;
    const good = {
      checkId: "home",
      status: "failed",
      baselinePath: "eyeshine/baselines/fp/home.png",
      actual: image("home"),
    };
    expect(decodeUpdatable(forge(good))).not.toBeNull();
    expect(decodeUpdatable(forge({ ...good, baselinePath: ".github/workflows/ci.png" }))).toBeNull();
    expect(decodeUpdatable(forge({ ...good, baselinePath: "../outside.png" }))).toBeNull();
    expect(decodeUpdatable(forge({ ...good, baselinePath: "eyeshine/x.yml" }))).toBeNull();
    expect(decodeUpdatable(forge({ ...good, status: "passed" }))).toBeNull();
    expect(decodeUpdatable(forge({ ...good, actual: { commit: "main", path: "x.png" } }))).toBeNull();
    expect(decodeUpdatable(forge({ ...good, actual: { commit: IMG, path: "a b.png" } }))).toBeNull();
    expect(decodeUpdatable(forge({ ...good, extra: 1 }))).toBeNull();
    expect(decodeUpdatable(`${UPDATABLE_PREFIX}not+base64url -->`)).toBeNull();
    expect(decodeUpdatable("no block")).toBeNull();
  });
});

describe("planUpdate", () => {
  const entry = (id: string) => ({
    checkId: id,
    status: "failed" as const,
    baselinePath: `eyeshine/baselines/fp/${id}.png`,
    actual: image(id),
  });
  const block: UpdatableBlock = { sha: SHA, entries: [entry("home"), entry("menu")] };
  const branch: PullRequestBranch = {
    headRef: "feat/x",
    headSha: SHA,
    headRepo: "acme/shop",
    baseRepo: "acme/shop",
  };
  const base = { block, branch, by: "ana", pullRequest: 7 };

  it("plans the requested checks", () => {
    expect(planUpdate({ ...base, checkIds: ["menu", "home", "menu"] })).toEqual({
      ok: true,
      entries: [entry("menu"), entry("home")],
      message: "eyeshine: accept 2 new baseline(s)\n\n- menu\n- home\n\nRequested by @ana in #7.",
    });
  });

  it("refuses what cannot be done safely", () => {
    expect(planUpdate({ ...base, block: null, checkIds: ["home"] })).toEqual({
      ok: false,
      error: "There are no updatable checks on this pull request.",
    });
    expect(planUpdate({ ...base, branch: { ...branch, headRepo: "eve/shop" }, checkIds: ["home"] })).toEqual({
      ok: false,
      error:
        "Baselines cannot be pushed to a branch of another repository (fork). Run `eyeshine ui --from <artifact>` or `eyeshine update` locally and push the result.",
    });
    expect(
      planUpdate({ ...base, branch: { ...branch, headSha: "d".repeat(40) }, checkIds: ["home"] }),
    ).toEqual({
      ok: false,
      error:
        "The pull request has new commits since these results; wait for the new run before updating baselines.",
    });
    expect(planUpdate({ ...base, checkIds: ["nope", "home", "other", "nope"] })).toEqual({
      ok: false,
      error: "Not updatable: `nope`, `other`",
    });
  });
});
