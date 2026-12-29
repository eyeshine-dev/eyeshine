import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GitHubContext } from "../cli/github";
import { COMMENT_MARKER } from "../core/markdown-summary";
import type { CheckResult, RunManifest } from "../core/schema/manifest";
import { summarize } from "../core/summary";
import { DEFAULT_BOT_LOGIN } from "./api";
import {
  handleReviewComment,
  handleReviewEdit,
  publishRunReview,
  pullRequestDecisions,
  type ReviewJobOptions,
} from "./flow";
import { decodeMetadata, encodeMetadata } from "./metadata";
import { decodeUpdatable } from "./updatable";

const SHA1 = "1".repeat(40);
const SHA2 = "2".repeat(40);
const H1 = "a".repeat(64);
const H2 = "b".repeat(64);
const IMAGES_COMMIT = "c0ffee".padEnd(40, "0");
const NEW_HEAD = "3".repeat(40);

const blobOf = (path: string) => createHash("sha1").update(path).digest("hex");

interface Comment {
  id: number;
  body: string;
  user: { login: string };
}

/** In-memory GitHub: comments of PR 7, statuses, permissions, the PR and a Git data API for images. */
function fakeGitHub(
  options: {
    author?: string;
    permissions?: Record<string, string>;
    imagesForbidden?: boolean;
    fork?: boolean;
  } = {},
) {
  const state = {
    comments: [] as Comment[],
    statuses: [] as Array<{ sha: string; state: string; description: string }>,
    reactions: [] as Array<{ id: number; content: string }>,
    blobs: 0,
    head: SHA1,
    nextId: 100,
    trees: [] as unknown[],
    gitCommits: [] as Array<Record<string, unknown>>,
    dispatches: [] as Array<{ workflow: string; ref: unknown }>,
    /** Files of the pull request branch: path → blob. */
    files: new Map<string, string>(),
  };
  let commits = 0;
  const permissions = options.permissions ?? { ana: "write", luis: "write", eve: "read" };
  const bot = { login: DEFAULT_BOT_LOGIN };
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const path = String(url).replace("https://api.github.com/repos/acme/shop", "");
    const body =
      init?.body === undefined ? undefined : (JSON.parse(String(init.body)) as Record<string, unknown>);
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
    const patch = path.match(/^\/issues\/comments\/(\d+)$/);
    const reaction = path.match(/^\/issues\/comments\/(\d+)\/reactions$/);
    const status = path.match(/^\/statuses\/([0-9a-f]+)$/);
    const permission = path.match(/^\/collaborators\/([^/]+)\/permission$/);
    if (method === "GET" && path.startsWith("/issues/7/comments"))
      return json(path.endsWith("page=1") ? state.comments : []);
    if (method === "POST" && path === "/issues/7/comments") {
      const comment = { id: state.nextId++, body: String(body?.body), user: bot };
      state.comments.push(comment);
      return json({ id: comment.id }, 201);
    }
    if (method === "PATCH" && patch) {
      const comment = state.comments.find((c) => c.id === Number(patch[1]));
      if (comment) comment.body = String(body?.body);
      return json({ id: Number(patch[1]) });
    }
    if (method === "POST" && reaction) {
      state.reactions.push({ id: Number(reaction[1]), content: String(body?.content) });
      return json({}, 201);
    }
    if (method === "POST" && status) {
      state.statuses.push({
        sha: String(status[1]),
        state: String(body?.state),
        description: String(body?.description),
      });
      return json({}, 201);
    }
    if (method === "GET" && path === "/pulls/7")
      return json({
        number: 7,
        state: "open",
        head: {
          sha: state.head,
          ref: "feat/x",
          repo: { full_name: options.fork ? "eve/shop" : "acme/shop" },
        },
        base: { repo: { full_name: "acme/shop" } },
        user: { login: options.author ?? "luis" },
      });
    if (method === "GET" && permission)
      return json({ permission: permissions[decodeURIComponent(String(permission[1]))] ?? "none" });
    if (path.startsWith("/git/") && options.imagesForbidden)
      return json({ message: "Resource not accessible" }, 403);
    if (method === "GET" && path === "/git/ref/heads/eyeshine-images")
      return json({ message: "Not Found" }, 404);
    if (method === "POST" && path === "/git/blobs") return json({ sha: `blob${++state.blobs}` }, 201);
    if (method === "POST" && path === "/git/trees") {
      state.trees.push(body);
      return json({ sha: "tree1" }, 201);
    }
    if (method === "POST" && path === "/git/commits") {
      state.gitCommits.push(body ?? {});
      const ours = /^eyeshine: (accept|undo)/.test(String(body?.message));
      return json({ sha: ours ? String(3 + commits++).repeat(40) : IMAGES_COMMIT }, 201);
    }
    if (method === "POST" && path === "/git/refs") return json({ object: { sha: IMAGES_COMMIT } }, 201);
    const contents = path.match(/^\/contents\/(.+)\?ref=([0-9a-f]+)$/);
    if (method === "GET" && contents) {
      const file = decodeURIComponent(String(contents[1]));
      const sha = contents[2] === IMAGES_COMMIT ? blobOf(file) : state.files.get(file);
      return sha === undefined ? json({ message: "Not Found" }, 404) : json({ type: "file", sha });
    }
    if (method === "GET" && path === `/git/commits/${state.head}`) return json({ tree: { sha: "tree0" } });
    if (method === "PATCH" && path === "/git/refs/heads/feat/x") {
      state.head = String(body?.sha);
      const tree = state.trees.at(-1) as { tree: Array<{ path: string; sha: string | null }> };
      for (const { path: file, sha } of tree.tree)
        if (sha === null) state.files.delete(file);
        else state.files.set(file, sha);
      return json({ object: { sha: state.head } });
    }
    const dispatch = path.match(/^\/actions\/workflows\/([^/]+)\/dispatches$/);
    if (method === "POST" && dispatch) {
      state.dispatches.push({ workflow: decodeURIComponent(String(dispatch[1])), ref: body?.ref });
      return new Response(null, { status: 204 });
    }
    return json({ message: "Not Found" }, 404);
  }) as typeof fetch;
  return { fn, state };
}

function check(id: string, status: CheckResult["status"], evidenceHash?: string): CheckResult {
  return {
    id,
    name: id,
    test: { title: id, titlePath: [id] },
    fingerprint: "fp",
    status,
    message: `${id} message`,
    baseline: { source: "exact" },
    artifacts:
      status === "passed" ? {} : { baseline: `checks/${id}/baseline.png`, actual: `checks/${id}/actual.png` },
    regions: [],
    clusters: [],
    ...(evidenceHash ? { review: { required: true, evidenceHash } } : {}),
    durationMs: 1,
  };
}

function manifest(checks: CheckResult[]): RunManifest {
  return {
    schemaVersion: 1,
    tool: { name: "eyeshine", version: "0.0.0" },
    run: { id: "run1", runner: "playwright", startedAt: "2026-12-14T10:00:00.000Z" },
    checks,
    summary: summarize(checks),
  };
}

const ctx: GitHubContext = {
  token: "t",
  repository: "acme/shop",
  apiUrl: "https://api.github.com",
  pullRequest: 7,
};
const run = manifest([
  check("home", "ai-rescued", H1),
  check("menu", "ai-rescued", H2),
  check("book", "passed"),
]);

let runDir: string;
beforeEach(async () => {
  runDir = await mkdtemp(join(tmpdir(), "eyeshine-flow-"));
  await mkdir(join(runDir, "checks/home"), { recursive: true });
  await writeFile(join(runDir, "checks/home/baseline.png"), new Uint8Array([1, 2, 3]));
  await writeFile(join(runDir, "checks/home/actual.png"), new Uint8Array([4, 5, 6]));
});
afterEach(async () => {
  await rm(runDir, { recursive: true, force: true });
});

async function setup(
  options: Parameters<typeof fakeGitHub>[0] & {
    allowSelfApproval?: boolean;
    baselinesDir?: string;
    dispatch?: string;
  } = {},
) {
  const gh = fakeGitHub(options);
  const logs: string[] = [];
  const flow = { ctx, botLogin: DEFAULT_BOT_LOGIN, fetchImpl: gh.fn, log: (l: string) => logs.push(l) };
  await publishRunReview(run, gh.state.head, {
    ...flow,
    images: {
      branch: "eyeshine-images",
      serverUrl: "https://github.com",
      runDir,
      ...(options.baselinesDir ? { baselinesDir: options.baselinesDir } : {}),
    },
  });
  const job: ReviewJobOptions = {
    ...flow,
    ctx: { token: "t", repository: "acme/shop", apiUrl: "https://api.github.com" },
    allowSelfApproval: options.allowSelfApproval ?? true,
    now: () => new Date("2026-12-14T15:00:00.000Z"),
    ...(options.dispatch ? { dispatchWorkflow: options.dispatch } : {}),
  };
  const sticky = () => gh.state.comments.findLast((c) => c.body.includes(COMMENT_MARKER)) as Comment;
  const comment = (login: string, body: string) =>
    handleReviewComment(
      {
        action: "created",
        issue: { number: 7, pull_request: {} },
        comment: { id: 900, body, user: { login } },
      },
      job,
    );
  /** Simulates a person editing the sticky comment (as GitHub does), then the edited event. */
  const edit = (login: string, change: (body: string) => string) => {
    const before = sticky().body;
    const after = change(before);
    sticky().body = after;
    return handleReviewEdit(
      {
        action: "edited",
        changes: { body: { from: before } },
        issue: { number: 7, pull_request: {} },
        comment: { id: sticky().id, body: after, user: { login: DEFAULT_BOT_LOGIN } },
        sender: { login },
      },
      job,
    );
  };
  const tick = (action: "approve" | "reject", id: string) => (body: string) =>
    body.replace(new RegExp(`- \\[ \\] .*<!-- eyeshine:${action}:${id} -->`), (line) =>
      line.replace("[ ]", "[x]"),
    );
  const replies = () => gh.state.comments.filter((c) => !c.body.includes(COMMENT_MARKER)).map((c) => c.body);
  return { gh, flow, job, comment, edit, tick, sticky, replies, logs };
}

describe("pull-request review flow", () => {
  it("publishes results with images, review boxes and a red status", async () => {
    const { gh, sticky, logs } = await setup();
    expect(gh.state.statuses).toEqual([
      { sha: SHA1, state: "failure", description: "2 visual change(s) awaiting review" },
    ]);
    const body = sticky().body;
    expect(body).toContain("**Review:** ⏳ awaiting review <!-- eyeshine:state:home -->");
    expect(body).toContain(
      "- [ ] Approve only this time, keep the current baseline <!-- eyeshine:approve:home -->",
    );
    expect(body).toContain(
      `<img src="https://github.com/acme/shop/blob/${IMAGES_COMMIT}/pr-7/run1/home/baseline.png?raw=true"`,
    );
    expect(body).toContain("/pr-7/run1/home/actual.png?raw=true");
    expect(body).not.toContain("/pr-7/run1/menu/");
    expect(logs).toContain("Images: 2 file(s) on eyeshine-images (c0ffee0)");
  });

  it("posts the comment without images when the token cannot write them", async () => {
    const { sticky, logs, gh } = await setup({ imagesForbidden: true });
    expect(sticky().body).not.toContain("<img");
    expect(logs.some((l) => l.startsWith("Images not published (GitHub API GET"))).toBe(true);
    expect(gh.state.statuses).toHaveLength(1);
  });

  it("lets the author approve their own changes by default", async () => {
    const { gh, comment, sticky, replies } = await setup();
    expect(await comment("luis", "/eyeshine approve -- anti-aliasing")).toMatch(
      /^Recorded 2 decision\(s\)\. Status: success/,
    );
    expect(gh.state.statuses.at(-1)).toEqual({
      sha: SHA1,
      state: "success",
      description: "2 AI-rescued change(s) reviewed",
    });
    expect(decodeMetadata(sticky().body).map((d) => [d.checkId, d.by, d.reason])).toEqual([
      ["home", "luis", "anti-aliasing"],
      ["menu", "luis", "anti-aliasing"],
    ]);
    expect(sticky().body).toContain("**Review:** ✅ approved by `luis` <!-- eyeshine:state:home -->");
    expect(replies().at(-1)).toContain("@luis Approved 2 check(s): `home`, `menu`");
  });

  it("keeps the heading up to date with every decision", async () => {
    const { sticky, edit, tick, comment } = await setup();
    const heading = () => sticky().body.split("\n").slice(1, 4).join("|");
    expect(heading()).toBe("## eyeshine — 🟡 2 pending review||1 passed, 2 ai-rescued (2 pending review)");
    await edit("ana", tick("approve", "home"));
    expect(heading()).toBe("## eyeshine — 🟡 1 pending review||1 passed, 2 ai-rescued (1 pending review)");
    await edit("ana", tick("reject", "menu"));
    expect(heading()).toBe("## eyeshine — ❌ 1 failing||1 passed, 2 ai-rescued (1 rejected)");
    await comment("ana", "/eyeshine approve menu");
    expect(heading()).toBe("## eyeshine — ✅ all 3 passed||1 passed, 2 ai-rescued");
    // Withdrawing a decision (a box unticked) puts the count back.
    await edit("ana", (body) =>
      body.replace(
        "- [x] Approve only this time, keep the current baseline <!-- eyeshine:approve:home -->",
        "- [ ] Approve only this time, keep the current baseline <!-- eyeshine:approve:home -->",
      ),
    );
    expect(heading()).toBe("## eyeshine — 🟡 1 pending review||1 passed, 2 ai-rescued (1 pending review)");
  });

  it("can forbid self-approval", async () => {
    const { comment } = await setup({ allowSelfApproval: false });
    expect(await comment("luis", "/eyeshine approve")).toBe(
      "Refused: Pull request authors cannot approve their own visual changes",
    );
    expect(await comment("ana", "/eyeshine approve home")).toMatch(/^Recorded 1 decision/);
  });

  it("approves and rejects with the review boxes, which stay ticked", async () => {
    const { gh, edit, tick, sticky, replies } = await setup();
    expect(await edit("ana", tick("approve", "home"))).toMatch(
      /^Recorded 1 decision\(s\)\. Status: failure — 1 visual change/,
    );
    expect(sticky().body).toContain("**Review:** ✅ approved by `ana` <!-- eyeshine:state:home -->");
    expect(sticky().body).toContain(
      "- [x] Approve only this time, keep the current baseline <!-- eyeshine:approve:home -->\n- [ ] Reject, it is a bug <!-- eyeshine:reject:home -->",
    );
    expect(replies().at(-1)).toContain("@ana Approved 1 check(s): `home`");
    expect(await edit("ana", tick("reject", "menu"))).toMatch(
      /Status: failure — 1 visual change\(s\) rejected/,
    );
    expect(sticky().body).toContain("**Review:** ❌ rejected by `ana` <!-- eyeshine:state:menu -->");
    expect(sticky().body).toContain(
      "- [ ] Approve only this time, keep the current baseline <!-- eyeshine:approve:menu -->\n- [x] Reject, it is a bug <!-- eyeshine:reject:menu -->",
    );
    // Switching menu from Reject to Approve unticks Reject.
    expect(await edit("ana", tick("approve", "menu"))).toMatch(
      /Status: success — 2 AI-rescued change\(s\) reviewed/,
    );
    expect(sticky().body).toContain(
      "- [x] Approve only this time, keep the current baseline <!-- eyeshine:approve:menu -->\n- [ ] Reject, it is a bug <!-- eyeshine:reject:menu -->",
    );
    expect(sticky().body).toContain("**Review:** ✅ approved by `ana` <!-- eyeshine:state:menu -->");
    expect(gh.state.statuses.at(-1)).toMatchObject({ sha: SHA1, state: "success" });
  });

  it("switching from Approve to Reject unticks Approve; unticking withdraws the decision", async () => {
    const { gh, edit, tick, sticky, replies } = await setup();
    await edit("ana", tick("approve", "home"));
    expect(await edit("ana", tick("reject", "home"))).toMatch(
      /^Recorded 1 decision\(s\)\. Status: failure — 1 visual change\(s\) rejected/,
    );
    expect(sticky().body).toContain(
      "- [ ] Approve only this time, keep the current baseline <!-- eyeshine:approve:home -->\n- [x] Reject, it is a bug <!-- eyeshine:reject:home -->",
    );
    expect(decodeMetadata(sticky().body).map((d) => [d.checkId, d.action])).toEqual([["home", "reject"]]);
    const untick = (body: string) =>
      body.replace(
        "- [x] Reject, it is a bug <!-- eyeshine:reject:home -->",
        "- [ ] Reject, it is a bug <!-- eyeshine:reject:home -->",
      );
    expect(await edit("ana", untick)).toMatch(
      /^Withdrew 1\. Status: failure — 2 visual change\(s\) awaiting review/,
    );
    expect(sticky().body).toContain("**Review:** ⏳ awaiting review <!-- eyeshine:state:home -->");
    expect(sticky().body).toContain(
      "- [ ] Approve only this time, keep the current baseline <!-- eyeshine:approve:home -->\n- [ ] Reject, it is a bug <!-- eyeshine:reject:home -->",
    );
    expect(decodeMetadata(sticky().body)).toEqual([]);
    expect(replies().at(-1)).toContain("@ana Withdrew the decision on `home`");
    expect(gh.state.statuses.at(-1)).toMatchObject({
      state: "failure",
      description: "2 visual change(s) awaiting review",
    });
  });

  it("refuses withdrawals by readers and keeps the boxes", async () => {
    const { edit, tick, sticky } = await setup();
    await edit("ana", tick("approve", "home"));
    const decided = sticky().body;
    const untick = (body: string) =>
      body.replace(
        "- [x] Approve only this time, keep the current baseline <!-- eyeshine:approve:home -->",
        "- [ ] Approve only this time, keep the current baseline <!-- eyeshine:approve:home -->",
      );
    expect(await edit("eve", untick)).toBe(
      "Refused: @eve needs write access to review visual changes (has read)",
    );
    expect(sticky().body).toBe(decided);
  });

  it("trusts the bot's text, not the edited one", async () => {
    const { gh, edit, tick, sticky } = await setup();
    const forged = encodeMetadata([
      { checkId: "menu", action: "approve", by: "boss", at: "t", evidenceHash: H2 },
    ]);
    const outcome = await edit("ana", (body) => `${tick("approve", "home")(body)}\n${forged}\nInjected text`);
    expect(outcome).toMatch(/^Recorded 1 decision/);
    expect(decodeMetadata(sticky().body).map((d) => [d.checkId, d.by])).toEqual([["home", "ana"]]);
    expect(sticky().body).not.toContain("Injected text");
    expect(gh.state.statuses.at(-1)).toMatchObject({
      state: "failure",
      description: "1 visual change(s) awaiting review",
    });
  });

  it("refuses boxes ticked by readers or both ways, and restores the comment", async () => {
    const { gh, edit, tick, sticky, replies } = await setup();
    const original = sticky().body;
    expect(await edit("eve", tick("approve", "home"))).toBe(
      "Refused: @eve needs write access to review visual changes (has read)",
    );
    expect(sticky().body).toBe(original);
    expect(replies().at(-1)).toContain("```text\n@eve needs write access");
    const both = (body: string) => tick("reject", "home")(tick("approve", "home")(body));
    expect(await edit("ana", both)).toMatch(/^Refused: Approve and Reject were both ticked for `home`/);
    expect(sticky().body).toBe(original);
    expect(gh.state.statuses.every((s) => s.state === "failure")).toBe(true);
  });

  it("ignores edits that are not ticks on the bot's comment", async () => {
    const { edit, sticky } = await setup();
    expect(await edit("ana", (body) => `${body}\nnote`)).toBe("No review box changed");
    const event = (author: string) => ({
      action: "edited",
      changes: {
        body: {
          from: `${COMMENT_MARKER}\n- [ ] Approve only this time, keep the current baseline <!-- eyeshine:approve:home -->`,
        },
      },
      issue: { number: 7, pull_request: {} },
      comment: {
        id: 5,
        body: `${COMMENT_MARKER}\n- [x] Approve only this time, keep the current baseline <!-- eyeshine:approve:home -->`,
        user: { login: author },
      },
      sender: { login: "ana" },
    });
    const job = {
      ctx,
      botLogin: DEFAULT_BOT_LOGIN,
      fetchImpl: fetch,
      log: () => {},
      allowSelfApproval: true,
    };
    expect(await handleReviewEdit(event("mallory"), job)).toBe("Not the eyeshine comment");
    expect(sticky().body).toContain("⏳ awaiting review");
  });

  it("re-runs honour decisions on unchanged evidence only", async () => {
    const { gh, comment, flow } = await setup();
    await comment("ana", "/eyeshine approve home");
    gh.state.head = SHA2;
    const next = manifest([check("home", "ai-rescued", H1), check("menu", "ai-rescued", "c".repeat(64))]);
    const reviewed = await publishRunReview(next, SHA2, flow);
    expect(reviewed.checks.find((c) => c.id === "home")?.review?.decision?.by).toBe("ana");
    expect(gh.state.statuses.at(-1)).toEqual({
      sha: SHA2,
      state: "failure",
      description: "1 visual change(s) awaiting review",
    });
  });

  it("does not turn an untested commit green", async () => {
    const { gh, comment } = await setup();
    gh.state.head = SHA2;
    expect(await comment("ana", "/eyeshine approve")).toContain("The latest commit has not been tested yet");
    expect(gh.state.statuses.filter((s) => s.sha === SHA2)).toEqual([]);
  });

  it("answers bad commands safely and ignores unrelated comments", async () => {
    const { gh, comment, replies } = await setup();
    expect(await comment("ana", "nice work")).toBe("No eyeshine command in the comment");
    expect(await comment("ana", "/eyeshine merge ![x](http://evil)")).toMatch(/^Refused: Unknown command/);
    expect(replies().at(-1)).toContain(
      '```text\nUnknown command "merge". Use approve, reject, update or undo.\n```',
    );
    expect(await comment("eve", "/eyeshine approve")).toBe(
      "Refused: @eve needs write access to review visual changes (has read)",
    );
    expect(await comment(DEFAULT_BOT_LOGIN, "/eyeshine approve")).toBe("Ignoring the bot's own comment");
    expect(gh.state.statuses.every((s) => s.state === "failure")).toBe(true);
  });
});

describe("one comment per run", () => {
  const rerun = async (s: Awaited<ReturnType<typeof setup>>, checks: CheckResult[], sha = SHA2) => {
    s.gh.state.head = sha;
    await publishRunReview(manifest(checks), sha, s.flow);
  };
  const results = (s: Awaited<ReturnType<typeof setup>>) =>
    s.gh.state.comments.filter((c) => /^<!-- eyeshine:(summary|superseded) -->/.test(c.body));

  it("writes new results in a new comment, with what changed, and keeps the earlier one as a record", async () => {
    const s = await setup({ baselinesDir: "eyeshine/baselines" });
    await s.edit("ana", s.tick("reject", "menu"));
    await rerun(s, [check("home", "passed"), check("menu", "ai-rejected", H2), check("book", "failed", H1)]);
    const [first, second] = results(s);
    expect(results(s)).toHaveLength(2);
    expect(s.sticky()).toBe(second);
    expect(second?.body).toContain(
      [
        "**Since the [previous results](https://github.com/acme/shop/pull/7#issuecomment-100):**",
        "",
        "- `home`: ai-rescued → **passed**",
        "- `menu`: ai-rescued → **ai-rejected**",
        "- `book`: passed → **failed**",
      ].join("\n"),
    );
    expect(second?.body).toContain("Commit 2222222");
    // The first one still tells what happened, and nothing can be decided in it.
    expect(first?.body).toContain(
      `## eyeshine — ❌ 1 failing\n\n> Results of an earlier run. [See the next ones](https://github.com/acme/shop/pull/7#issuecomment-${second?.id}).`,
    );
    expect(first?.body).toContain("**Review:** ❌ rejected by `ana`");
    expect(first?.body).toContain("- ☑ Reject, it is a bug");
    expect(first?.body).toContain("**Review:** nobody decided on these results");
    expect(first?.body).toContain("actual.png?raw=true");
    expect(first?.body).not.toMatch(
      /- \[[ x]\]|eyeshine:(help|state|decisions|reviewable|updatable|summary)/,
    );
  });

  it("updates the comment when the results are the same, so other commits do not fill the conversation", async () => {
    const s = await setup();
    await rerun(s, [check("home", "ai-rescued", "c".repeat(64)), check("menu", "ai-rescued", H2)]);
    const since = "- `home`: still ai-rescued, with other differences";
    expect(s.sticky().body).toContain(since);
    const third = "4".repeat(40);
    await rerun(s, [check("home", "ai-rescued", "c".repeat(64)), check("menu", "ai-rescued", H2)], third);
    expect(results(s)).toHaveLength(2);
    expect(s.sticky().body).toContain("Commit 4444444");
    expect(s.sticky().body).toContain(since);
  });

  it("does not decide on earlier results, not even from an edit that was already on its way", async () => {
    const s = await setup();
    const stale = s.sticky();
    const before = stale.body;
    await rerun(s, [check("home", "ai-rescued", H1), check("menu", "failed", H2)]);
    const kept = stale.body;
    const outcome = await handleReviewEdit(
      {
        action: "edited",
        changes: { body: { from: before } },
        issue: { number: 7, pull_request: {} },
        comment: {
          id: stale.id,
          body: s.tick("approve", "home")(before),
          user: { login: DEFAULT_BOT_LOGIN },
        },
        sender: { login: "ana" },
      },
      s.job,
    );
    expect(outcome).toBe("Refused: There are newer results in this pull request: decide on those.");
    expect(stale.body).toBe(kept);
    expect(decodeMetadata(s.sticky().body)).toEqual([]);
  });

  it("gives the runner the decisions of the pull request, and obeys a withdrawal made during the tests", async () => {
    const s = await setup();
    await s.comment("ana", "/eyeshine approve home");
    const decisions = await pullRequestDecisions(ctx, DEFAULT_BOT_LOGIN, s.gh.fn);
    expect(decisions).toMatchObject([{ checkId: "home", action: "approve", by: "ana", evidenceHash: H1 }]);
    const decided = check("home", "ai-rescued", H1);
    const [{ checkId: _, ...decision }] = decisions as [(typeof decisions)[number]];
    const tested = { ...decided, review: { required: true, evidenceHash: H1, decision } };
    await s.edit("ana", (body) => body.replace(/- \[x\](.*eyeshine:approve:home)/, "- [ ]$1"));
    s.gh.state.head = SHA2;
    const reviewed = await publishRunReview(manifest([tested]), SHA2, s.flow);
    expect(reviewed.summary.pendingReview).toBe(1);
    expect(s.gh.state.statuses.at(-1)).toMatchObject({ sha: SHA2, state: "failure" });
  });
});

describe("baseline updates from the pull request", () => {
  const DIR = "apps/demo/eyeshine/baselines";
  const BOX = "- [ ] Approve and make it the new baseline <!-- eyeshine:update:home -->";
  const tickUpdate = (body: string) => body.replace(BOX, BOX.replace("[ ]", "[x]"));
  const accepted = (gh: ReturnType<typeof fakeGitHub>) =>
    gh.state.gitCommits.filter((c) => String(c.message).startsWith("eyeshine: accept"));

  it("offers the box for checks whose capture was uploaded", async () => {
    const { sticky } = await setup({ baselinesDir: DIR });
    expect(sticky().body).toContain(BOX);
    expect(sticky().body).not.toContain("eyeshine:update:menu");
    expect(decodeUpdatable(sticky().body)).toEqual({
      sha: SHA1,
      entries: [
        {
          checkId: "home",
          status: "ai-rescued",
          baselinePath: `${DIR}/fp/home.png`,
          actual: { commit: IMAGES_COMMIT, path: "pr-7/run1/home/actual.png" },
        },
      ],
    });
    const plain = await setup();
    expect(plain.sticky().body).not.toContain("eyeshine:update");
  });

  it("/eyeshine update commits the capture, marks the box and runs the tests again", async () => {
    const { gh, comment, sticky, replies } = await setup({ baselinesDir: DIR, dispatch: "visual.yml" });
    expect(await comment("ana", "/eyeshine update home")).toBe(
      "Committed 1 baseline(s) in 3333333. The visual tests are running again (`visual.yml`).",
    );
    expect(gh.state.trees.at(-1)).toEqual({
      base_tree: "tree0",
      tree: [
        {
          path: `${DIR}/fp/home.png`,
          mode: "100644",
          type: "blob",
          sha: blobOf("pr-7/run1/home/actual.png"),
        },
      ],
    });
    expect(accepted(gh)).toEqual([
      {
        message: "eyeshine: accept 1 new baseline(s)\n\n- home\n\nRequested by @ana in #7.",
        tree: "tree1",
        parents: [SHA1],
      },
    ]);
    expect(gh.state.head).toBe(NEW_HEAD);
    expect(gh.state.statuses.at(-1)).toEqual({
      sha: NEW_HEAD,
      state: "pending",
      description: "New baseline committed: the visual tests are running",
    });
    expect(gh.state.dispatches).toEqual([{ workflow: "visual.yml", ref: "feat/x" }]);
    expect(sticky().body).toContain(
      "- [x] Approve and make it the new baseline <!-- eyeshine:update:home --> — committed in 3333333 by `ana`",
    );
    expect(replies().at(-1)).toBe(
      "@ana Committed 1 new baseline(s) to `feat/x` (3333333):\n- `home` → `apps/demo/eyeshine/baselines/fp/home.png`\n\nThe visual tests are running again (`visual.yml`).\n\nA mistake? Untick the box, or comment `/eyeshine undo home`.",
    );
  });

  it("says what has to happen for the tests to run, and leaves the other checks as they were", async () => {
    const dispatched = await setup({ baselinesDir: DIR, dispatch: "visual.yml" });
    await dispatched.edit("ana", tickUpdate);
    expect(dispatched.sticky().body).toContain(
      "## eyeshine — 🔄 new baseline committed: the visual tests are running\n",
    );
    const { gh, edit, sticky, replies } = await setup({ baselinesDir: DIR });
    await edit("ana", tickUpdate);
    const { body } = sticky();
    expect(body).toContain("## eyeshine — 🔄 new baseline committed: approve the workflows to test it\n");
    expect(body).toContain(
      "**Review:** 🔄 approved as the new baseline by `ana` <!-- eyeshine:state:home -->",
    );
    expect(body).toContain("**Review:** ⏳ awaiting review <!-- eyeshine:state:menu -->");
    expect(replies().at(-1)).toContain("press **Approve workflows to run** at the end of this pull request");
    expect(gh.state.statuses.at(-1)?.description).toBe(
      "New baseline committed: approve the workflows to test it",
    );
  });

  it("ticking the box does the same as the command", async () => {
    const { gh, edit, sticky } = await setup({ baselinesDir: DIR });
    expect(await edit("ana", tickUpdate)).toMatch(
      /^Committed 1 baseline\(s\) in 3333333\. GitHub does not start/,
    );
    expect(accepted(gh)).toHaveLength(1);
    expect(gh.state.dispatches).toEqual([]);
    expect(sticky().body).toContain("<!-- eyeshine:update:home --> — committed in 3333333 by `ana`");
  });

  describe("changing one's mind", () => {
    const FILE = `${DIR}/fp/home.png`;
    const OLD = "0".repeat(40);
    const NEW = blobOf("pr-7/run1/home/actual.png");
    const untick = (marker: string) => (body: string) =>
      body.replace(new RegExp(`- \\[x\\](.*<!-- eyeshine:${marker} -->)`), "- [ ]$1");
    const accept = async (old: string | null = OLD) => {
      const s = await setup({ baselinesDir: DIR, dispatch: "visual.yml" });
      if (old !== null) s.gh.state.files.set(FILE, old);
      await s.edit("ana", tickUpdate);
      expect(s.gh.state.files.get(FILE)).toBe(NEW);
      return s;
    };
    const passing = [check("home", "passed"), check("menu", "ai-rescued", H2), check("book", "passed")];

    it("unticking a new baseline puts the previous one back and runs the tests", async () => {
      const s = await accept();
      expect(await s.edit("ana", untick("update:home"))).toBe(
        "Restored 1 baseline(s) in 4444444. The visual tests are running again (`visual.yml`).",
      );
      expect(s.gh.state.files.get(FILE)).toBe(OLD);
      expect(s.gh.state.gitCommits.at(-1)?.message).toBe(
        "eyeshine: undo 1 new baseline(s)\n\n- home\n\nRequested by @ana in #7.",
      );
      expect(s.gh.state.dispatches).toHaveLength(2);
      expect(s.gh.state.statuses.at(-1)).toEqual({
        sha: "4".repeat(40),
        state: "pending",
        description: "Previous baseline restored: the visual tests are running",
      });
      const { body } = s.sticky();
      expect(body).toContain("## eyeshine — 🔄 previous baseline restored: the visual tests are running\n");
      expect(body).toContain(BOX);
      expect(body).toContain("**Review:** ⏳ awaiting review <!-- eyeshine:state:home -->");
      expect(s.replies().at(-1)).toContain(
        "@ana Restored the previous baseline of `home` in `feat/x` (4444444).",
      );
      // Every choice is available again, also the same one.
      expect(await s.edit("ana", tickUpdate)).toMatch(/^Committed 1 baseline/);
      expect(s.gh.state.files.get(FILE)).toBe(NEW);
    });

    it("deletes the picture when there was no baseline before", async () => {
      const s = await accept(null);
      await s.edit("ana", untick("update:home"));
      expect(s.gh.state.files.has(FILE)).toBe(false);
    });

    it("ticking another box takes the baseline back and records that decision", async () => {
      const s = await accept();
      expect(await s.edit("ana", s.tick("reject", "home"))).toMatch(
        /^Restored 1 baseline.*Recorded 1 decision/,
      );
      expect(s.gh.state.files.get(FILE)).toBe(OLD);
      const { body } = s.sticky();
      // The tests of that commit are running: the title does not give a result yet, only the counts change.
      expect(body).toContain(
        "## eyeshine — 🔄 previous baseline restored: the visual tests are running\n\n1 passed, 2 ai-rescued (1 pending review, 1 rejected)",
      );
      expect(body).toContain("**Review:** ❌ rejected by `ana` <!-- eyeshine:state:home -->");
      expect(body).toMatch(
        /- \[ \] .*eyeshine:update:home -->\n- \[ \] .*approve:home -->\n- \[x\] .*reject:home/,
      );
    });

    it("a new baseline replaces an earlier decision on the same differences", async () => {
      const s = await setup({ baselinesDir: DIR });
      await s.edit("ana", s.tick("approve", "home"));
      await s.edit("ana", tickUpdate);
      expect(decodeMetadata(s.sticky().body)).toEqual([]);
      expect(s.sticky().body).toMatch(
        /- \[x\] .*eyeshine:update:home --> — committed.*\n- \[ \] .*approve:home/,
      );
    });

    it("lists the accepted baselines once their checks pass, to take them back later", async () => {
      const s = await accept();
      await publishRunReview(manifest(passing), s.gh.state.head, s.flow);
      const { body } = s.sticky();
      expect(body).not.toContain("eyeshine:update:home");
      expect(body).toContain(
        "**New baselines accepted in this pull request.** Untick one to go back to the previous baseline:\n\n" +
          "- [x] `home`, by `ana` in 3333333 <!-- eyeshine:accepted:home -->",
      );
      // The earlier comment does not have the list, nor its boxes.
      expect(s.gh.state.comments.filter((c) => c.body.includes("eyeshine:accepted"))).toHaveLength(1);
      expect(await s.edit("ana", untick("accepted:home"))).toMatch(/^Restored 1 baseline/);
      expect(s.gh.state.files.get(FILE)).toBe(OLD);
      expect(s.sticky().body).not.toContain("eyeshine:accepted");
    });

    it("never undoes somebody else's change", async () => {
      const s = await accept();
      s.gh.state.files.set(FILE, "9".repeat(40));
      const before = s.sticky().body;
      expect(await s.edit("ana", untick("update:home"))).toBe(
        "Refused: The baseline of `home` changed after it was accepted: change it with a commit.",
      );
      expect(s.sticky().body).toBe(before);
      expect(s.gh.state.files.get(FILE)).toBe("9".repeat(40));
      await publishRunReview(manifest(passing), s.gh.state.head, s.flow);
      expect(s.sticky().body).not.toContain("New baselines accepted");
    });

    it("needs the same permission as accepting", async () => {
      const s = await accept();
      expect(await s.edit("eve", untick("update:home"))).toMatch(/^Refused: @eve needs write access/);
      expect(s.gh.state.files.get(FILE)).toBe(NEW);
      expect(s.sticky().body).toMatch(/- \[x\] .*eyeshine:update:home --> — committed/);
    });

    it("/eyeshine undo does the same, for baselines and for decisions", async () => {
      const s = await accept();
      await s.comment("ana", "/eyeshine approve menu");
      expect(await s.comment("ana", "/eyeshine undo menu home")).toMatch(
        /^Withdrew 1\..*Restored 1 baseline/,
      );
      expect(s.gh.state.files.get(FILE)).toBe(OLD);
      expect(decodeMetadata(s.sticky().body)).toEqual([]);
      expect(await s.comment("ana", "/eyeshine undo home")).toBe("Refused: Nothing to undo for `home`.");
      expect(await s.comment("ana", "/eyeshine undo")).toBe("Refused: undo needs at least one check id");
    });
  });

  it("accepts more baselines without waiting for the tests of the first one", async () => {
    await mkdir(join(runDir, "checks/menu"), { recursive: true });
    await writeFile(join(runDir, "checks/menu/actual.png"), new Uint8Array([7]));
    const { gh, edit, sticky } = await setup({ baselinesDir: DIR });
    await edit("ana", tickUpdate);
    expect(decodeUpdatable(sticky().body)).toMatchObject({ sha: NEW_HEAD, entries: [{ checkId: "menu" }] });
    expect(await edit("ana", (b) => b.replace(/- \[ \](.*eyeshine:update:menu)/, "- [x]$1"))).toMatch(
      /^Committed 1/,
    );
    expect(accepted(gh).map((c) => c.parents)).toEqual([[SHA1], [NEW_HEAD]]);
  });

  it("refuses readers, forks, stale results and unknown checks without committing", async () => {
    const reader = await setup({ baselinesDir: DIR });
    expect(await reader.edit("eve", tickUpdate)).toMatch(/^Refused: @eve needs write access/);
    expect(reader.sticky().body).toContain(BOX);
    expect(await reader.comment("ana", "/eyeshine update menu")).toBe("Refused: Not updatable: `menu`");
    expect(await reader.edit("ana", (b) => tickUpdate(reader.tick("approve", "menu")(b)))).toBe(
      "Refused: Change one box at a time: nothing was recorded.",
    );
    reader.gh.state.head = SHA2;
    expect(await reader.comment("ana", "/eyeshine update home")).toBe(
      "Refused: The pull request has new commits since these results; wait for the new run before updating baselines.",
    );
    expect(accepted(reader.gh)).toEqual([]);
    const fork = await setup({ baselinesDir: DIR, fork: true });
    expect(await fork.comment("ana", "/eyeshine update home")).toMatch(
      /^Refused: Baselines cannot be pushed to a branch of another repository \(fork\)/,
    );
    expect(accepted(fork.gh)).toEqual([]);
  });
});
