import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type CheckRequest, runCheck } from "../core/check";
import { makeDecision, recordDecisions } from "../core/review";
import { resolveConfig } from "../core/schema/config";
import type { RegionRule } from "../core/schema/regions";
import { createImage, encodePng } from "../engine/image";
import type { RgbaImage } from "../engine/types";
import { createVerdictCache } from "./cache";
import { createAiReviewer } from "./reviewer";
import type { VisionModel, VisionRequest } from "./types";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "eyeshine-reviewer-"));
  await mkdir(join(root, ".git"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

type Reply = string | Error;
const answer = (equivalent: boolean, confidence = 0.9, explanation = "explained") =>
  JSON.stringify({
    equivalent,
    category: equivalent ? "dynamic-content" : "content-change",
    confidence,
    explanation,
  });

function fakeModel(replies: { region?: Reply; rescue?: Reply; explain?: Reply }) {
  const calls: Record<"region" | "rescue" | "explain", VisionRequest[]> = {
    region: [],
    rescue: [],
    explain: [],
  };
  const model: VisionModel = {
    provider: "fake",
    model: "v1",
    async complete(request) {
      const first = request.parts[0];
      const text = first?.type === "text" ? first.text : "";
      const kind = text.startsWith("Judge the region")
        ? "region"
        : text.startsWith("Explain")
          ? "explain"
          : "rescue";
      calls[kind].push(request);
      const reply = replies[kind];
      if (reply === undefined) throw new Error(`unexpected ${kind} request`);
      if (reply instanceof Error) throw reply;
      return { text: reply };
    },
  };
  return { model, calls };
}

/** 60x40 white image with optional black boxes. */
function image(boxes: Array<[number, number, number, number]> = [], width = 60, height = 40): RgbaImage {
  const img = createImage(width, height);
  for (const [x0, y0, w, h] of boxes) {
    for (let y = y0; y < y0 + h; y++)
      for (let x = x0; x < x0 + w; x++) img.data.set([0, 0, 0, 255], (y * width + x) * 4);
  }
  return img;
}

const clockRule: RegionRule = {
  type: "ai",
  name: "clock",
  rect: { x: 0, y: 0, width: 20, height: 10 },
  prompt: "The time may change",
};

function request(img: RgbaImage, rules: RegionRule[], extra: Partial<CheckRequest> = {}): CheckRequest {
  return {
    rootDir: root,
    config: resolveConfig(),
    runner: "cli",
    test: { title: "home", titlePath: ["home"] },
    index: 0,
    rules,
    capture: {
      png: encodePng(img),
      dpr: 1,
      selectorRects: {},
      environment: {
        browser: "chromium",
        viewport: { width: 60, height: 40 },
        platform: "linux",
      },
    },
    updateMode: "missing",
    ci: false,
    ...extra,
  };
}

const aiConfig = (overrides: Record<string, unknown> = {}) =>
  resolveConfig({ ai: { provider: { type: "replay", cassetteDir: "c" }, cache: false, ...overrides } }).ai!;

async function withBaseline(rules: RegionRule[] = []) {
  await runCheck(request(image(), rules, { updateMode: "all" }));
}

describe("AI regions", () => {
  it("accepts an AI region whose change follows the rule", async () => {
    await withBaseline([clockRule]);
    const { model, calls } = fakeModel({ region: answer(true) });
    const ai = createAiReviewer({ ai: aiConfig(), model });
    const out = await runCheck(request(image([[2, 2, 5, 5]]), [clockRule], { ai }));
    expect(out.check.status).toBe("passed");
    expect(out.pass).toBe(true);
    expect(out.check.regions[0]).toMatchObject({ type: "ai", passed: true, verdictIndex: 0 });
    expect(out.check.ai?.verdicts[0]).toMatchObject({
      kind: "region",
      target: { type: "region", index: 0 },
      equivalent: true,
    });
    expect(calls.region).toHaveLength(1);
    const prompt = calls.region[0]?.parts[0];
    expect(prompt?.type === "text" && prompt.text).toContain("The time may change");
    expect(calls.region[0]?.parts.filter((p) => p.type === "image")).toHaveLength(3);
  });

  it("rejects without rescue when the AI says the rule is broken", async () => {
    await withBaseline([clockRule]);
    const { model, calls } = fakeModel({ region: answer(false, 0.95, "The clock disappeared") });
    const out = await runCheck(
      request(image([[2, 2, 5, 5]]), [clockRule], { ai: createAiReviewer({ ai: aiConfig(), model }) }),
    );
    expect(out.check.status).toBe("ai-rejected");
    expect(out.pass).toBe(false);
    expect(out.message).toContain('AI rejected region "clock": The clock disappeared');
    expect(calls.rescue).toHaveLength(0);
  });

  it("fails without rejecting when the AI is unsure or unavailable", async () => {
    await withBaseline([clockRule]);
    const unsure = fakeModel({ region: answer(true, 0.4) });
    const out = await runCheck(
      request(image([[2, 2, 5, 5]]), [clockRule], {
        ai: createAiReviewer({ ai: aiConfig(), model: unsure.model }),
      }),
    );
    expect(out.check.status).toBe("failed");
    expect(out.message).toContain("AI not confident enough: 0.40 < 0.70");

    const down = fakeModel({ region: new Error("HTTP 503") });
    const out2 = await runCheck(
      request(image([[2, 2, 5, 5]]), [clockRule], {
        ai: createAiReviewer({ ai: aiConfig(), model: down.model }),
      }),
    );
    expect(out2.check.status).toBe("failed");
    expect(out2.check.ai?.verdicts[0]?.error).toBe("HTTP 503");
  });
});

describe("rescue", () => {
  it("rescues under the review policy and asks for review", async () => {
    await withBaseline();
    const { model, calls } = fakeModel({ rescue: answer(true, 0.92, "Only the date changed") });
    const out = await runCheck(
      request(image([[30, 20, 4, 4]]), [], { ai: createAiReviewer({ ai: aiConfig(), model }) }),
    );
    expect(out.check.status).toBe("ai-rescued");
    expect(out.pass).toBe(true);
    expect(out.check.review?.required).toBe(true);
    expect(out.message).toContain("AI rescued (0.92): Only the date changed — needs review");
    expect(out.check.ai?.verdicts).toHaveLength(1);
    expect(out.check.ai?.verdicts[0]).toMatchObject({ kind: "rescue", target: { type: "image", index: 0 } });
    // 1 area (baseline, actual, diff) + overview
    expect(calls.rescue[0]?.parts.filter((p) => p.type === "image")).toHaveLength(4);
  });

  it("honours a person's decision on the same evidence", async () => {
    await withBaseline();
    const { model } = fakeModel({ rescue: answer(true, 0.92, "Only the date changed") });
    const ai = createAiReviewer({ ai: aiConfig(), model });
    const first = await runCheck(request(image([[30, 20, 4, 4]]), [], { ai }));
    const decide = async (action: "approve" | "reject") =>
      recordDecisions(root, ".eyeshine", [
        {
          checkId: first.check.id,
          decision: makeDecision(first.check, { action, by: "raul", reason: "real bug" }),
        },
      ]);
    await decide("reject");
    const rejected = await runCheck(request(image([[30, 20, 4, 4]]), [], { ai }));
    expect(rejected.pass).toBe(false);
    expect(rejected.message).toContain("[rejected by raul: real bug]");
    await decide("approve");
    const approved = await runCheck(request(image([[30, 20, 4, 4]]), [], { ai }));
    expect(approved.pass).toBe(true);
    expect(approved.message).toContain("[approved by raul: real bug]");
    // different evidence: the decision does not apply
    const other = await runCheck(request(image([[10, 10, 4, 4]]), [], { ai }));
    expect(other.message).not.toContain("by raul");
  });

  it("keeps the decision and the verdict when only an ignored area changes", async () => {
    const ignoredClock: RegionRule = { type: "ignore", rect: { x: 0, y: 0, width: 10, height: 10 } };
    await withBaseline([ignoredClock]);
    const { model, calls } = fakeModel({ rescue: answer(true, 0.92, "Anti-aliasing") });
    const cache = createVerdictCache(join(root, "cache"));
    const ai = createAiReviewer({ ai: aiConfig(), model, cache });
    const title = [30, 20, 4, 4] as const;
    const at = (clock: readonly [number, number, number, number]) =>
      runCheck(request(image([[...clock], [...title]]), [ignoredClock], { ai }));
    const first = await at([2, 2, 5, 5]);
    await recordDecisions(root, ".eyeshine", [
      { checkId: first.check.id, decision: makeDecision(first.check, { action: "approve", by: "ana" }) },
    ]);
    const later = await at([4, 1, 3, 8]);
    expect(later.message).toContain("[approved by ana]");
    expect(later.check.ai?.verdicts[0]).toMatchObject({ kind: "rescue", cached: true });
    expect(calls.rescue).toHaveLength(1);
  });

  it("does not ask again about differences that a person reviewed: the model could change its mind", async () => {
    const changed = () => image([[30, 20, 4, 4]]);
    for (const [action, pass] of [
      ["approve", true],
      ["reject", false],
    ] as const) {
      await withBaseline();
      const yes = fakeModel({ rescue: answer(true) });
      const first = await runCheck(
        request(changed(), [], { ai: createAiReviewer({ ai: aiConfig(), model: yes.model }) }),
      );
      await recordDecisions(root, ".eyeshine", [
        { checkId: first.check.id, decision: makeDecision(first.check, { action, by: "ana" }) },
      ]);
      // In CI there is no cache of answers, and the model now says the opposite.
      const no = fakeModel({ rescue: answer(false, 0.95, "The background changed") });
      const ai = createAiReviewer({ ai: aiConfig(), model: no.model, failOnPending: true });
      const later = await runCheck(request(changed(), [], { ai }));
      expect([later.check.status, later.pass]).toEqual(["ai-rescued", pass]);
      expect(later.message).toContain(
        `the same differences that a person reviewed [${action === "approve" ? "approved" : "rejected"} by ana]`,
      );
      expect(no.calls.rescue).toHaveLength(0);
      // Any other difference is a new question.
      const other = await runCheck(request(image([[30, 20, 5, 4]]), [], { ai }));
      expect(other.check.status).toBe("ai-rejected");
      expect(no.calls.rescue).toHaveLength(1);
    }
  });

  it("fails the runner while pending when failOnPending is set, and passes without review under `pass`", async () => {
    await withBaseline();
    const { model } = fakeModel({ rescue: answer(true) });
    const pending = await runCheck(
      request(image([[30, 20, 4, 4]]), [], {
        ai: createAiReviewer({ ai: aiConfig(), model, failOnPending: true }),
      }),
    );
    expect([pending.check.status, pending.pass]).toEqual(["ai-rescued", false]);
    const free = await runCheck(
      request(image([[30, 20, 4, 4]]), [], {
        ai: createAiReviewer({ ai: aiConfig({ rescue: "pass" }), model }),
      }),
    );
    expect([free.check.status, free.pass, free.check.review?.required]).toEqual(["ai-rescued", true, false]);
  });

  it("records an AI rejection and low confidence differently", async () => {
    await withBaseline();
    const no = fakeModel({ rescue: answer(false, 0.9, "The price changed") });
    const rejected = await runCheck(
      request(image([[30, 20, 4, 4]]), [], { ai: createAiReviewer({ ai: aiConfig(), model: no.model }) }),
    );
    expect(rejected.check.status).toBe("ai-rejected");
    expect(rejected.message).toContain("AI confirmed the change: The price changed");

    const unsure = fakeModel({ rescue: answer(true, 0.5) });
    const failed = await runCheck(
      request(image([[30, 20, 4, 4]]), [], { ai: createAiReviewer({ ai: aiConfig(), model: unsure.model }) }),
    );
    expect(failed.check.status).toBe("failed");
    expect(failed.message).toContain("AI not confident enough: 0.50 < 0.70");
  });

  it("keeps the deterministic failure when the model is down", async () => {
    await withBaseline();
    const { model, calls } = fakeModel({ rescue: new Error("timeout") });
    const out = await runCheck(
      request(image([[30, 20, 4, 4]]), [], { ai: createAiReviewer({ ai: aiConfig(), model }) }),
    );
    expect(out.check.status).toBe("failed");
    expect(out.message).toContain("(AI unavailable: timeout)");
    expect(calls.explain).toHaveLength(0);
  });

  it("uses only the overview for size mismatches", async () => {
    await withBaseline();
    const { model, calls } = fakeModel({ rescue: answer(false) });
    await runCheck(request(image([], 60, 44), [], { ai: createAiReviewer({ ai: aiConfig(), model }) }));
    const images = calls.rescue[0]?.parts.filter((p) => p.type === "image") ?? [];
    expect(images).toHaveLength(1);
    expect(images[0]?.type === "image" && images[0].label).toMatch(/^Overview/);
  });
});

describe("explanations", () => {
  it("explains each changed area when rescue is off, without changing the result", async () => {
    await withBaseline();
    const { model, calls } = fakeModel({ explain: answer(false, 0.8, "A black square appeared") });
    const out = await runCheck(
      request(
        image([
          [2, 2, 3, 3],
          [40, 25, 3, 3],
        ]),
        [],
        { ai: createAiReviewer({ ai: aiConfig({ rescue: "off" }), model }) },
      ),
    );
    expect(out.check.status).toBe("failed");
    expect(calls.explain).toHaveLength(2);
    expect(out.check.clusters.map((c) => c.verdictIndex)).toEqual([0, 1]);
    expect(out.message).toContain("; AI: A black square appeared");

    const quiet = fakeModel({});
    const silent = await runCheck(
      request(image([[2, 2, 3, 3]]), [], {
        ai: createAiReviewer({ ai: aiConfig({ rescue: "off", explain: false }), model: quiet.model }),
      }),
    );
    expect(silent.check.status).toBe("failed");
    expect(silent.check.ai?.verdicts).toEqual([]);
  });
});
