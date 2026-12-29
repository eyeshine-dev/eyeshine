import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VisionRequest } from "../ai/types";
import { beginRun, finalizeRun, writeCheck } from "../core/run-store";
import { resolveConfig } from "../core/schema/config";
import type { CheckResult, RunManifest } from "../core/schema/manifest";
import { createImage, encodePng } from "../engine/image";
import { startUiServer, type UiServer } from "./server";

let root: string;
let server: UiServer;
const RUN = "20261214-110000-cccc";
const TOKEN = "t".repeat(64);

function check(id: string, status: CheckResult["status"]): CheckResult {
  return {
    id,
    name: id,
    test: { title: id, titlePath: [id] },
    fingerprint: "chrome-1280x800@1x-linux",
    status,
    baseline: { source: "exact" },
    artifacts: { actual: `checks/${id}/actual.png` },
    regions: [],
    clusters: [],
    review: { required: status === "ai-rescued", evidenceHash: `ev-${id}` },
    durationMs: 1,
  };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "eyeshine-ui-"));
  await beginRun(root, ".eyeshine", { id: RUN, runner: "cli", startedAt: "2026-12-14T11:00:00.000Z" });
  for (const c of [check("home", "ai-rescued"), check("menu", "failed")]) {
    await writeCheck(root, ".eyeshine", c);
    await mkdir(join(root, ".eyeshine/current/checks", c.id), { recursive: true });
    await writeFile(join(root, ".eyeshine/current/checks", c.id, "actual.png"), encodePng(createImage(3, 2)));
  }
  await finalizeRun(root, ".eyeshine", { toolVersion: "0.0.0" });
  await writeFile(join(root, "secret.png"), encodePng(createImage(1, 1)));
  await writeFile(join(root, "app.mjs"), "console.log('app')");
  server = await startUiServer({
    rootDir: root,
    config: resolveConfig({}),
    appScript: join(root, "app.mjs"),
    token: TOKEN,
    reviewer: "raul",
  });
});

afterEach(async () => {
  await server.close();
  await rm(root, { recursive: true, force: true });
});

interface Answer {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** Raw HTTP request (fetch forbids setting Host). */
function call(
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port: server.port,
        path,
        method: options.method ?? "GET",
        headers: options.headers ?? {},
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

const auth = () => ({ cookie: `eyeshine_token=${TOKEN}` });
const post = (body: unknown, extra: Record<string, string> = {}) =>
  call(`/api/runs/${RUN}/decisions`, {
    method: "POST",
    headers: { ...auth(), "content-type": "application/json", "x-eyeshine": "1", ...extra },
    body: JSON.stringify(body),
  });

describe("ui server security", () => {
  it("exchanges the one-time token for an HttpOnly SameSite cookie", async () => {
    expect(server.url).toBe(`http://127.0.0.1:${server.port}/?token=${TOKEN}`);
    const ok = await call(`/?token=${TOKEN}`);
    expect(ok.status).toBe(303);
    expect(ok.headers.location).toBe("/");
    expect(String(ok.headers["set-cookie"])).toContain(
      `eyeshine_token=${TOKEN}; HttpOnly; SameSite=Strict; Path=/`,
    );
    expect((await call("/?token=wrong")).status).toBe(403);
  });

  it("refuses requests without the cookie or with a foreign Host", async () => {
    expect((await call("/")).status).toBe(401);
    expect((await call("/api/runs")).status).toBe(401);
    expect((await call("/api/runs", { headers: { ...auth(), cookie: "eyeshine_token=nope" } })).status).toBe(
      401,
    );
    expect((await call("/", { headers: { ...auth(), host: "evil.example" } })).status).toBe(421);
    expect((await call("/", { headers: { ...auth(), host: `localhost:${server.port}` } })).status).toBe(200);
  });

  it("serves the app with strict security headers", async () => {
    const page = await call("/", { headers: auth() });
    expect(page.status).toBe(200);
    expect(page.body).toContain('<script type="module" src="/assets/app.js"></script>');
    expect(page.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(page.headers["content-security-policy"]).toContain("script-src 'self'");
    expect(page.headers["x-content-type-options"]).toBe("nosniff");
    expect((await call("/assets/app.js", { headers: auth() })).headers["content-type"]).toContain(
      "text/javascript",
    );
    expect((await call("/assets/ui.css", { headers: auth() })).status).toBe(200);
    expect(JSON.parse((await call("/api/config", { headers: auth() })).body)).toEqual({ reviewer: "raul" });
  });

  it("serves only PNG files inside run directories", async () => {
    const ok = await call(`/files/runs/${RUN}/checks/home/actual.png`, { headers: auth() });
    expect(ok.status).toBe(200);
    expect(ok.headers["content-type"]).toBe("image/png");
    for (const path of [
      `/files/runs/${RUN}/manifest.json`,
      `/files/runs/${RUN}/../../secret.png`,
      `/files/runs/${RUN}/checks/%2e%2e/%2e%2e/%2e%2e/%2e%2e/secret.png`,
      `/files/runs/${RUN}/checks%2f..%2f..%2f..%2f..%2fsecret.png`,
      `/files/runs/..%2f..%2f/secret.png`,
      `/files/runs/${RUN}/checks/home/missing.png`,
      `/files/runs/${RUN}/checks/home/actual.png%00.png`,
      "/files/runs/%E0%A4%A/x.png",
    ]) {
      const res = await call(path, { headers: auth() });
      expect([400, 404], path).toContain(res.status);
    }
  });

  it("lists runs and returns manifests", async () => {
    const runs = JSON.parse((await call("/api/runs", { headers: auth() })).body) as Array<{ id: string }>;
    expect(runs.map((r) => r.id)).toEqual([RUN]);
    const manifest = JSON.parse((await call(`/api/runs/${RUN}`, { headers: auth() })).body) as RunManifest;
    expect(manifest.summary.pendingReview).toBe(1);
    expect((await call("/api/runs/..%2f..", { headers: auth() })).status).toBe(404);
    expect((await call("/api/runs/20261214-999999-zzzz", { headers: auth() })).status).toBe(404);
  });

  it("applies decisions only with the anti-CSRF header and a same-origin Origin", async () => {
    const body = { action: "approve", checkIds: ["home"], by: "raul", reason: "noise" };
    expect((await post(body, { "x-eyeshine": "0" })).status).toBe(403);
    expect((await post(body, { origin: "http://evil.example" })).status).toBe(403);
    expect((await post({ ...body, action: "delete" })).status).toBe(400);
    expect((await post({ ...body, by: "  " })).status).toBe(400);
    expect((await post({ ...body, checkIds: ["menu"] })).status).toBe(400); // approve needs ai-rescued
    expect(
      (
        await call(`/api/runs/${RUN}/decisions`, {
          method: "POST",
          headers: { ...auth(), "x-eyeshine": "1" },
          body: "x".repeat(70_000),
        })
      ).status,
    ).toBe(413);
    expect((await call("/api/runs", { method: "DELETE", headers: auth() })).status).toBe(405);

    const ok = await post(body, { origin: `http://127.0.0.1:${server.port}` });
    expect(ok.status).toBe(200);
    const result = JSON.parse(ok.body) as { manifest: RunManifest; lines: string[] };
    expect(result.lines).toEqual(["approve: home"]);
    expect(result.manifest.summary.pendingReview).toBe(0);
    const again = JSON.parse((await call(`/api/runs/${RUN}`, { headers: auth() })).body) as RunManifest;
    expect(again.checks.find((c) => c.id === "home")?.review?.decision?.by).toBe("raul");
  });
});

describe("region editor API", () => {
  const regionsPath = (checkId: string, run = RUN) =>
    `/api/runs/${encodeURIComponent(run)}/checks/${encodeURIComponent(checkId)}/regions`;
  const put = (checkId: string, body: unknown, extra: Record<string, string> = {}) =>
    call(regionsPath(checkId), {
      method: "PUT",
      headers: { ...auth(), "content-type": "application/json", "x-eyeshine": "1", ...extra },
      body: JSON.stringify(body),
    });
  const regions = [{ type: "ignore", rect: { x: 0, y: 0, width: 2, height: 1 }, name: "corner" }];

  it("reads and writes the regions file of a check of the run", async () => {
    const empty = await call(regionsPath("home"), { headers: auth() });
    expect(empty.status).toBe(200);
    expect(JSON.parse(empty.body)).toEqual({
      path: "eyeshine/regions/home.json",
      exists: false,
      regions: [],
    });
    const saved = await put("home", { regions });
    expect(saved.status).toBe(200);
    expect(JSON.parse(saved.body)).toEqual({ path: "eyeshine/regions/home.json", exists: true, regions });
    const file = JSON.parse(await readFile(join(root, "eyeshine/regions/home.json"), "utf8"));
    expect(file).toMatchObject({ version: 1, checkId: "home", regions });
    expect(JSON.parse((await call(regionsPath("home"), { headers: auth() })).body).regions).toEqual(regions);
  });

  it("needs the token, the x-eyeshine header and the same origin to write", async () => {
    expect((await call(regionsPath("home"))).status).toBe(401);
    expect((await put("home", { regions }, { "x-eyeshine": "" })).status).toBe(403);
    expect((await put("home", { regions }, { origin: "http://evil.example" })).status).toBe(403);
    expect((await put("home", { regions }, { cookie: "eyeshine_token=nope" })).status).toBe(401);
    await expect(readFile(join(root, "eyeshine/regions/home.json"))).rejects.toThrow();
  });

  it("only edits checks of a known run and refuses invalid regions", async () => {
    expect((await call(regionsPath("home", "20990101-000000-none"), { headers: auth() })).status).toBe(404);
    expect((await call(regionsPath("nope"), { headers: auth() })).status).toBe(404);
    expect((await put("nope", { regions })).status).toBe(404);
    const invalid = await put("home", { regions: [{ type: "ai", rect: regions[0]?.rect, prompt: "" }] });
    expect(invalid.status).toBe(400);
    expect(JSON.parse(invalid.body).error).toMatch(/^Invalid regions \(regions\.0\.prompt\)/);
    expect(
      (await call(regionsPath("home"), { method: "DELETE", headers: { ...auth(), "x-eyeshine": "1" } }))
        .status,
    ).toBe(405);
  });

  it("edits one regions file for all the projects of a check", async () => {
    const manifestFile = join(root, ".eyeshine/runs", RUN, "manifest.json");
    const manifest = JSON.parse(await readFile(manifestFile, "utf8")) as RunManifest;
    manifest.checks.push({ ...check("cart", "failed"), id: "cart.mobile", variant: "mobile" });
    await writeFile(manifestFile, JSON.stringify(manifest));
    expect(JSON.parse((await put("cart.mobile", { regions })).body).path).toBe("eyeshine/regions/cart.json");
  });

  it("refuses a hostile check id coming from a run manifest (CI artifacts)", async () => {
    const manifestFile = join(root, ".eyeshine/runs", RUN, "manifest.json");
    const manifest = JSON.parse(await readFile(manifestFile, "utf8")) as RunManifest;
    manifest.checks.push({ ...check("x", "failed"), id: "../../escape" });
    await writeFile(manifestFile, JSON.stringify(manifest));
    const answer = await put("../../escape", { regions });
    expect(answer.status).toBe(400);
    expect(JSON.parse(answer.body).error).toBe("This check id cannot name a regions file");
    await expect(readFile(join(root, "escape.json"))).rejects.toThrow();
  });
});

describe("prompt playground API", () => {
  const tryPath = `/api/runs/${RUN}/checks/home/regions/try`;
  const rule = {
    name: "corner",
    rect: { x: 0, y: 0, width: 3, height: 2 },
    prompt: "Anything may change here.",
  };
  const answer = {
    equivalent: true,
    category: "dynamic-content",
    confidence: 0.9,
    explanation: "Only the corner changed.",
  };

  /** Gives the "home" check a baseline that differs from its capture, and restarts the server with AI. */
  async function withAi(complete: () => Promise<{ text: string }>): Promise<VisionRequest[]> {
    const runDir = join(root, ".eyeshine/runs", RUN);
    const baseline = createImage(3, 2);
    baseline.data[0] = 0;
    await writeFile(join(runDir, "checks/home/baseline.png"), encodePng(baseline));
    const manifestFile = join(runDir, "manifest.json");
    const manifest = JSON.parse(await readFile(manifestFile, "utf8")) as RunManifest;
    for (const c of manifest.checks) {
      if (c.id === "home") {
        c.artifacts.baseline = "checks/home/baseline.png";
        c.image = { width: 3, height: 2, dpr: 1 };
      }
    }
    await writeFile(manifestFile, JSON.stringify(manifest));
    await server.close();
    const requests: VisionRequest[] = [];
    server = await startUiServer({
      rootDir: root,
      config: resolveConfig({
        ai: {
          provider: { type: "openai-compatible", baseURL: "http://127.0.0.1:9", model: "m" },
          cache: false,
        },
      }),
      appScript: join(root, "app.mjs"),
      token: TOKEN,
      aiModel: {
        provider: "fake",
        model: "fake-vision",
        complete: (request) => {
          requests.push(request);
          return complete();
        },
      },
    });
    return requests;
  }

  const tryIt = (body: unknown, extra: Record<string, string> = {}) =>
    call(tryPath, {
      method: "POST",
      headers: { ...auth(), "content-type": "application/json", "x-eyeshine": "1", ...extra },
      body: JSON.stringify(body),
    });

  it("explains that AI is not configured", async () => {
    const answerNoAi = await tryIt({ rule });
    expect(answerNoAi.status).toBe(409);
    expect(JSON.parse(answerNoAi.body).error).toMatch(/^AI is not configured/);
  });

  it("asks the configured model about the region", async () => {
    const requests = await withAi(async () => ({ text: JSON.stringify(answer) }));
    const result = await tryIt({ rule });
    expect(result.status).toBe(200);
    expect(JSON.parse(result.body)).toMatchObject({
      outcome: "accepted",
      message: "AI accepts the change (confidence 0.90): Only the corner changed.",
      diffPixels: 1,
      verdict: { provider: "fake", model: "fake-vision", cached: false },
    });
    expect(requests).toHaveLength(1);
    expect(await readFile(join(root, "eyeshine/regions/home.json")).catch(() => null)).toBeNull();
  });

  it("needs the x-eyeshine header, a valid rule and one try at a time", async () => {
    let release: () => void = () => {};
    const requests = await withAi(
      () =>
        new Promise((resolveAnswer) => {
          release = () => resolveAnswer({ text: JSON.stringify(answer) });
        }),
    );
    expect((await tryIt({ rule }, { "x-eyeshine": "" })).status).toBe(403);
    const invalid = await tryIt({ rule: { ...rule, prompt: "  " } });
    expect(invalid.status).toBe(400);
    expect(JSON.parse(invalid.body).error).toBe(
      "Invalid rule (rule.prompt): Write the rule the AI should apply",
    );
    expect((await tryIt({ rule: { ...rule, selector: ".x" } })).status).toBe(400);
    const first = tryIt({ rule });
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    const busy = await tryIt({ rule });
    expect(busy.status).toBe(429);
    release();
    expect((await first).status).toBe(200);
    expect((await call(tryPath, { headers: auth() })).status).toBe(404);
  });
});
