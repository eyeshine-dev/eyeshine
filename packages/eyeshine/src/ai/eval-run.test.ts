import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveConfig } from "../core/schema/config";
import { createImage, encodePng } from "../engine/image";
import { scoreEval } from "./eval";
import { evalCases, loadEvalDataset, runEval, unstableCases } from "./eval-run";
import type { VisionModel } from "./types";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "eyeshine-eval-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function withBox(x: number, y: number): Uint8Array {
  const img = createImage(40, 20);
  for (let yy = y; yy < y + 4; yy++)
    for (let xx = x; xx < x + 4; xx++) img.data.set([0, 0, 0, 255], (yy * 40 + xx) * 4);
  return encodePng(img);
}

const reply = (equivalent: boolean, confidence = 0.9) =>
  JSON.stringify({
    equivalent,
    category: equivalent ? "dynamic-content" : "content-change",
    confidence,
    explanation: "x",
  });

function model(answers: { region: string[]; rescue: string[] }): VisionModel {
  const next = { region: 0, rescue: 0 };
  return {
    provider: "fake",
    model: "v1",
    async complete(request) {
      const first = request.parts[0];
      const kind = first?.type === "text" && first.text.startsWith("Judge the region") ? "region" : "rescue";
      const list = answers[kind];
      const text = list[next[kind] % list.length];
      next[kind]++;
      if (text === undefined) throw new Error(`no ${kind} answer`);
      return { text };
    },
  };
}

async function dataset(): Promise<string> {
  await writeFile(join(dir, "plain.png"), encodePng(createImage(40, 20)));
  await writeFile(join(dir, "box-left.png"), withBox(2, 2));
  await writeFile(join(dir, "box-right.png"), withBox(30, 10));
  const file = join(dir, "dataset.json");
  await writeFile(
    file,
    JSON.stringify({
      version: 1,
      cases: [
        {
          id: "new-box",
          baseline: "plain.png",
          actual: "box-right.png",
          judge: "rescue",
          expected: "different",
        },
        {
          id: "clock",
          baseline: "plain.png",
          actual: "box-left.png",
          regions: [
            {
              type: "ai",
              name: "clock",
              rect: { x: 0, y: 0, width: 10, height: 10 },
              prompt: "time may change",
            },
          ],
          judge: { region: "clock" },
          expected: "equivalent",
        },
        { id: "same", baseline: "plain.png", actual: "plain.png", judge: "rescue", expected: "equivalent" },
      ],
    }),
  );
  return file;
}

const config = resolveConfig({ ai: { provider: { type: "replay", cassetteDir: "c" } } });

describe("runEval", () => {
  it("judges every case through the reviewer and scores it", async () => {
    const file = await dataset();
    const data = await loadEvalDataset(file);
    const outcomes = await runEval(data, file, {
      model: model({ region: [reply(true)], rescue: [reply(false, 0.95)] }),
      ai: config.ai!,
      comparison: config.comparison,
    });
    expect(outcomes.map((o) => [o.caseId, o.model, o.answer, o.error])).toEqual([
      ["new-box", "fake/v1", { equivalent: false, confidence: 0.95 }, undefined],
      ["clock", "fake/v1", { equivalent: true, confidence: 0.9 }, undefined],
      ["same", "fake/v1", null, "nothing to judge: the comparison is identical"],
    ]);
    const [metrics] = scoreEval(evalCases(data), outcomes, 0.7);
    expect(metrics).toMatchObject({ truePasses: 1, trueRejects: 1, errors: 1, falseRescues: 0, accuracy: 1 });
  });

  it("repeats cases and reports unstable decisions", async () => {
    const file = await dataset();
    const data = await loadEvalDataset(file);
    const outcomes = await runEval(data, file, {
      model: model({ region: [reply(true)], rescue: [reply(false), reply(true)] }),
      ai: config.ai!,
      comparison: config.comparison,
      runs: 2,
    });
    expect(outcomes).toHaveLength(6);
    expect(unstableCases(outcomes, 0.7)).toEqual(["new-box"]);
  });

  it("records model failures as errors", async () => {
    const file = await dataset();
    const data = await loadEvalDataset(file);
    const failing: VisionModel = {
      provider: "fake",
      model: "down",
      complete: async () => {
        throw new Error("HTTP 503");
      },
    };
    const outcomes = await runEval(data, file, {
      model: failing,
      ai: config.ai!,
      comparison: config.comparison,
    });
    expect(outcomes[0]).toMatchObject({ answer: null, error: "HTTP 503" });
  });
});

describe("loadEvalDataset", () => {
  it("rejects selector regions and invalid files", async () => {
    const file = join(dir, "bad.json");
    await writeFile(
      file,
      JSON.stringify({
        version: 1,
        cases: [
          {
            id: "x",
            baseline: "a.png",
            actual: "b.png",
            regions: [{ type: "ignore", selector: ".x" }],
            judge: "rescue",
            expected: "different",
          },
        ],
      }),
    );
    await expect(loadEvalDataset(file)).rejects.toThrow(/rect targets/);
    await writeFile(file, JSON.stringify({ version: 2, cases: [] }));
    await expect(loadEvalDataset(file)).rejects.toThrow();
  });
});
