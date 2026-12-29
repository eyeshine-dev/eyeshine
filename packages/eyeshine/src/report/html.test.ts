import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CheckResult, RunManifest } from "../core/schema/manifest";
import {
  escapeHtml,
  renderCheck,
  renderReport,
  sortChecks,
  writeReport,
  writeSingleFileReport,
} from "./html";

function check(id: string, status: CheckResult["status"], extra: Partial<CheckResult> = {}): CheckResult {
  return {
    id,
    name: id,
    test: { title: id, titlePath: ["Home", id] },
    fingerprint: "fp",
    status,
    baseline: { source: "exact" },
    artifacts: {},
    regions: [],
    clusters: [],
    durationMs: 1,
    ...extra,
  };
}

const zero = {
  total: 0,
  passed: 0,
  failed: 0,
  new: 0,
  aiRescued: 0,
  aiRejected: 0,
  error: 0,
  pendingReview: 0,
};
const run = {
  id: "20261214-100000-abcd",
  runner: "playwright" as const,
  startedAt: "2026-12-14T10:00:00.000Z",
};

function manifest(checks: CheckResult[], summary = zero): RunManifest {
  return { schemaVersion: 1, tool: { name: "eyeshine", version: "1.0.0" }, run, checks, summary };
}

describe("escapeHtml", () => {
  it("escapes the five special characters", () => {
    expect(escapeHtml(`<a href="x">Tom & 'Jerry'</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/a&gt;",
    );
  });
});

describe("sortChecks", () => {
  it("orders by severity then id without mutating the input", () => {
    const input = [
      check("b", "passed"),
      check("a", "passed"),
      check("z", "failed"),
      check("e", "error"),
      check("n", "new"),
      check("r", "ai-rescued"),
    ];
    expect(sortChecks(input).map((c) => c.id)).toEqual(["e", "z", "r", "n", "a", "b"]);
    expect(input[0]?.id).toBe("b");
  });
});

describe("renderCheck", () => {
  it("renders header, badge, test path and message", () => {
    const html = renderCheck(check("cart--total", "failed", { message: "3 pixels <differ>" }));
    expect(html).toMatch(/^<article class="check status-failed" id="check-cart--total">/);
    expect(html).toContain('<span class="badge badge-failed">failed</span>');
    expect(html).toContain('<p class="test">Home › cart--total</p>');
    expect(html).toContain('<p class="message">3 pixels &lt;differ&gt;</p>');
  });

  it("reserves the place of the images when the size of the capture is known", () => {
    const image = { width: 1280, height: 800, dpr: 1 };
    const html = renderCheck(check("x", "passed", { artifacts: { actual: "x/actual.png" }, image }));
    expect(html).toContain('alt="Actual of x" width="1280" height="800" loading="lazy">');
  });

  it("omits optional sections", () => {
    const html = renderCheck(check("x", "passed"));
    expect(html).not.toContain('class="message"');
    expect(html).not.toContain('class="images"');
    expect(html).not.toContain('class="regions"');
    expect(html).not.toContain('class="verdicts"');
  });

  it("shows the artifacts in order", () => {
    const html = renderCheck(
      check("x", "failed", {
        artifacts: { diff: "x/diff.png", actual: "x/actual.png", baseline: "x/baseline.png" },
      }),
    );
    const order = ["Baseline", "Actual", "Diff"].map((c) => html.indexOf(`<figcaption>${c}</figcaption>`));
    expect(order.every((i) => i > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html).toContain('<img src="x/actual.png" alt="Actual of x" loading="lazy">');
  });

  it("renders regions and AI verdicts", () => {
    const html = renderCheck(
      check("x", "ai-rescued", {
        regions: [
          {
            index: 0,
            name: "Clock",
            type: "ignore",
            rect: { x: 0, y: 0, width: 1, height: 1 },
            diffPixels: 3,
            diffRatio: 0.03,
            passed: true,
          },
          {
            index: 1,
            selector: ".fab",
            type: "displacement",
            rect: null,
            diffPixels: 0,
            diffRatio: 0.1236,
            passed: false,
          },
          { index: 2, type: "tolerance", rect: null, diffPixels: 0, diffRatio: 0, passed: true },
        ],
        ai: {
          verdicts: [
            {
              kind: "rescue",
              explanation: "Only the <date> changed",
              provider: "p",
              model: "m",
              cacheKey: "k",
              cached: false,
            },
          ],
        },
      }),
    );
    expect(html).toContain('<table class="regions">');
    expect(html).toMatch(/<td>Clock<\/td>\s*<td>ignore<\/td>\s*<td>pass<\/td>\s*<td>3\.00%<\/td>/);
    expect(html).toMatch(/<td>\.fab<\/td>\s*<td>displacement<\/td>\s*<td>fail<\/td>\s*<td>12\.36%<\/td>/);
    expect(html).toMatch(/<td>#2<\/td>/);
    expect(html).toContain('<section class="verdicts">');
    expect(html).toContain("Only the &lt;date&gt; changed");
  });
});

describe("renderReport", () => {
  const m = manifest([check("ok", "passed"), check("bad", "failed", { message: "nope" })], {
    ...zero,
    total: 3,
    passed: 1,
    failed: 1,
    aiRescued: 1,
    pendingReview: 1,
  });

  it("is a self-contained document", () => {
    const html = renderReport(m);
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain("<title>eyeshine report — 20261214-100000-abcd</title>");
    expect(html).toContain("<h1>eyeshine report — 20261214-100000-abcd</h1>");
    expect(html).toContain("<style>");
    expect(html).not.toMatch(/<link |https?:\/\/| src="(?!data:)/);
  });

  it("summarises the counts", () => {
    const html = renderReport(m);
    expect(html).toContain('<span class="count count-passed">1 passed</span>');
    expect(html).toContain('<span class="count count-failed">1 failed</span>');
    expect(html).toContain('<span class="count count-aiRescued">1 ai-rescued</span>');
    expect(html).toContain('<span class="count count-pending">1 pending review</span>');
    expect(html).not.toContain("count-new");
  });

  it("lists failures before passes", () => {
    const html = renderReport(m);
    expect(html.indexOf('id="check-bad"')).toBeLessThan(html.indexOf('id="check-ok"'));
  });

  it("supports a custom title and empty runs", () => {
    const html = renderReport(manifest([]), { title: "Nightly <run>" });
    expect(html).toContain("<title>Nightly &lt;run&gt;</title>");
    expect(html).toContain('<p class="empty">No checks in this run.</p>');
  });
});

describe("writeReport", () => {
  it("writes report.html into the run directory", async () => {
    const dir = await mkdtemp(join(tmpdir(), "eyeshine-report-"));
    try {
      const file = await writeReport(
        dir,
        manifest([check("ok", "passed")], { ...zero, total: 1, passed: 1 }),
      );
      expect(file).toBe(join(dir, "report.html"));
      expect(await readFile(file, "utf8")).toContain('id="check-ok"');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("warnings and rejected rescues", () => {
  it("shows warnings escaped", () => {
    const html = renderCheck(check("home", "passed", { warnings: ['Selector "a > b" matches no element'] }));
    expect(html).toContain('<p class="warning">⚠ Selector &quot;a &gt; b&quot; matches no element</p>');
    expect(renderCheck(check("home", "passed"))).not.toContain('class="warning"');
  });

  it("shows the warnings of the run in the header", () => {
    const html = renderReport({ ...manifest([]), warnings: ["Selector <x>"] });
    expect(html).toContain('<p class="warning">⚠ Selector &lt;x&gt;</p>\n</header>');
  });

  it("counts rejected rescues in the header", () => {
    const summary = { ...zero, total: 1, aiRescued: 1, rejected: 1 };
    expect(renderReport(manifest([], summary))).toContain(
      '<span class="count count-rejected">1 rejected</span>',
    );
    expect(renderReport(manifest([]))).not.toContain("rejected</span>");
  });
});

describe("writeSingleFileReport", () => {
  const artifactsOf = (id: string) => ({ baseline: `${id}/baseline.png`, actual: `${id}/actual.png` });
  const run = manifest(
    [
      check("fine", "passed", { artifacts: artifactsOf("fine") }),
      check("broken", "failed", { artifacts: artifactsOf("broken") }),
      check("outside", "passed", { artifacts: { actual: "../secret.png" } }),
      check("missing", "passed", { artifacts: { actual: "missing/actual.png" } }),
    ],
    { ...zero, total: 4, passed: 3, failed: 1 },
  );
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "eyeshine-single-"));
    await writeFile(join(dir, "secret.png"), "SECRET");
    for (const id of ["fine", "broken"]) {
      await mkdir(join(dir, "run", id), { recursive: true });
      await writeFile(join(dir, "run", id, "baseline.png"), "AAAA");
      await writeFile(join(dir, "run", id, "actual.png"), "BBBB");
    }
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const written = async (maxImageBytes?: number) => {
    const file = await writeSingleFileReport(
      join(dir, "run"),
      run,
      join(dir, "new/folder/r.html"),
      maxImageBytes,
    );
    expect(file).toBe(join(dir, "new/folder/r.html"));
    const articles = (await readFile(file, "utf8")).split("<article").slice(1);
    return new Map(articles.map((html) => [html.match(/id="check-([^"]+)"/)?.[1], html]));
  };

  it("carries the images inside, and nothing from outside the run", async () => {
    const checks = await written();
    for (const id of ["fine", "broken"]) {
      expect([...(checks.get(id) ?? "").matchAll(/src="([^"]+)"/g)].map((m) => m[1])).toEqual([
        "data:image/png;base64,QUFBQQ==",
        "data:image/png;base64,QkJCQg==",
      ]);
    }
    for (const id of ["outside", "missing"]) {
      expect(checks.get(id)).not.toContain("<img");
      expect(checks.get(id)).toContain('<p class="left-out">The images of this check are not in this file.');
    }
  });

  it("keeps the checks that need attention when not everything fits", async () => {
    const checks = await written(8);
    expect(checks.get("broken")).toContain("<img");
    expect(checks.get("fine")).toContain('class="left-out"');
  });
});
