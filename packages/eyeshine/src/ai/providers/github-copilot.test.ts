import type { Model } from "@microsoft/copilot-sdk";
import { describe, expect, it, vi } from "vitest";
import { createImage, decodePng, encodePng } from "../../engine/image";
import type { VisionRequest } from "../types";
import {
  type CopilotSdk,
  createCopilotModel,
  fitImages,
  imageLimit,
  memorySessionFs,
  sdkLoadError,
} from "./github-copilot";

const model = (id: string, vision: boolean, images?: number, state = "enabled") =>
  ({
    id,
    name: id,
    policy: { state },
    capabilities: {
      supports: { vision },
      limits: images === undefined ? {} : { vision: { max_prompt_images: images } },
    },
  }) as unknown as Model;
const MODELS = [model("sees", true, 5), model("blind", false), model("off", true, 5, "disabled")];

function picture(width: number, height: number, grey: number): Uint8Array {
  const image = createImage(width, height);
  image.data.fill(grey);
  for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
  return encodePng(image);
}
const image = (label: string, png = picture(4, 2, 0)) => ({
  type: "image" as const,
  png,
  label,
  ...(label.includes("diff") ? { optional: true as const } : {}),
});
const request: VisionRequest = {
  system: "You review screenshots",
  parts: [{ type: "text", text: "Judge the offer" }, image("Region — baseline"), image("Region — actual")],
  temperature: 0,
  maxTokens: 600,
};

/**
 * The SDK as the provider sees it. `answer` is the text, an error, or a function that decides when to answer; `chosen`
 * is the model that answers and, when `vision` is given, what Copilot's event says about it.
 */
function fakeSdk(
  answer: string | Error | (() => Promise<string>),
  over: Record<string, unknown> = {},
  chosen: { model?: string; vision?: boolean } = {},
) {
  let listener: (event: unknown) => void = () => undefined;
  const sendAndWait = vi.fn(async () => {
    if (chosen.vision !== undefined) {
      const modelInfo = { capabilities: { supports: { vision: chosen.vision } } };
      listener({ type: "model.model_call_started", data: { model: chosen.model, modelInfo } });
    }
    if (answer instanceof Error) throw answer;
    return { data: { content: typeof answer === "string" ? answer : await answer(), model: chosen.model } };
  });
  const on = (handler: typeof listener) => {
    listener = handler;
  };
  const client = {
    start: vi.fn(async () => undefined),
    stop: vi.fn(async () => []),
    forceStop: vi.fn(async () => undefined),
    getAuthStatus: vi.fn(async () => ({ isAuthenticated: true })),
    listModels: vi.fn(async () => MODELS),
    createSession: vi.fn(async () => ({ sendAndWait, on })),
    ...over,
  };
  const options: Record<string, unknown>[] = [];
  const sdk = {
    CopilotClient: function CopilotClient(o: Record<string, unknown>) {
      options.push(o);
      return client;
    },
    RuntimeConnection: { forSpawnedStdio: (o: unknown) => ({ kind: "spawned-stdio", ...(o as object) }) },
  };
  return { client, options, sendAndWait, load: async () => sdk as unknown as CopilotSdk };
}

describe("createCopilotModel", () => {
  it("asks once, as a plain model: our prompt, labelled images, no tools and nothing of the user's setup", async () => {
    const { client, options, sendAndWait, load } = fakeSdk('{"equivalent":true}');
    const copilot = createCopilotModel({ model: "sees", timeoutMs: 5000, load });
    expect([copilot.provider, copilot.model]).toEqual(["github-copilot", "sees"]);
    expect(await copilot.complete(request)).toEqual({ text: '{"equivalent":true}' });

    expect(options[0]).toMatchObject({ mode: "empty", runtime: { kind: "spawned-stdio" } });
    expect(options[0]).not.toHaveProperty("github");
    expect(client.createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "sees",
        systemMessage: { mode: "replace", content: "You review screenshots" },
        tools: { availableTools: [] },
        github: { telemetryEnabled: false },
      }),
    );
    expect(sendAndWait).toHaveBeenCalledWith(
      {
        // The model does not see the names of the attachments, so the prompt says what they are.
        prompt: "Judge the offer\n\nAttached images:\nImage 1. Region — baseline\nImage 2. Region — actual",
        attachments: [
          { type: "blob", mimeType: "image/png", data: expect.any(String) },
          { type: "blob", mimeType: "image/png", data: expect.any(String) },
        ],
      },
      5000,
    );
    expect(client.stop).toHaveBeenCalledTimes(1);
    expect(client.forceStop).not.toHaveBeenCalled();
  });

  it("uses only the given token", async () => {
    const { options, load } = fakeSdk("{}");
    await createCopilotModel({ model: "sees", token: "secret", load }).complete(request);
    expect(options[0]?.github).toEqual({ token: "secret", useLoggedInUser: false });
  });

  it("checks the model once", async () => {
    const { client, load } = fakeSdk("{}");
    const copilot = createCopilotModel({ model: "sees", load });
    await copilot.complete(request);
    await copilot.complete(request);
    expect(client.listModels).toHaveBeenCalledTimes(1);
  });

  it("never asks a model that cannot see the images", async () => {
    const { client, sendAndWait, load } = fakeSdk("{}");
    await expect(createCopilotModel({ model: "blind", load }).complete(request)).rejects.toThrow(
      'github-copilot: "blind" cannot see images. Models that can see images: sees',
    );
    expect(sendAndWait).not.toHaveBeenCalled();
    expect(client.forceStop).toHaveBeenCalledTimes(1);
  });

  it("says how to sign in", async () => {
    const { load } = fakeSdk("{}", { getAuthStatus: async () => ({ isAuthenticated: false }) });
    await expect(createCopilotModel({ model: "sees", load }).complete(request)).rejects.toThrow(
      /^github-copilot: not signed in\. Sign in with "copilot" or "gh auth login", or set COPILOT_GITHUB_TOKEN$/,
    );
  });

  it("names the provider in every failure", async () => {
    const ask = (answer: string | Error) =>
      createCopilotModel({ model: "sees", load: fakeSdk(answer).load }).complete(request);
    await expect(ask(new Error("402 quota exceeded"))).rejects.toThrow("github-copilot: 402 quota exceeded");
    await expect(ask("")).rejects.toThrow("github-copilot: empty response");
  });

  it("does not leave the program running when there is no answer in time or the caller gives up", async () => {
    const never = () => new Promise<string>(() => undefined);
    const slow = fakeSdk(never);
    await expect(
      createCopilotModel({ model: "sees", timeoutMs: 20, load: slow.load }).complete(request),
    ).rejects.toThrow("github-copilot: no answer after 20 ms");
    expect(slow.client.forceStop).toHaveBeenCalledTimes(1);

    const aborted = fakeSdk(never);
    const caller = new AbortController();
    const pending = createCopilotModel({ model: "sees", load: aborted.load }).complete({
      ...request,
      signal: caller.signal,
    });
    caller.abort(new Error("stopped by the user"));
    await expect(pending).rejects.toThrow(/^stopped by the user$/);
    expect(aborted.client.forceStop).toHaveBeenCalledTimes(1);
  });
});

describe('model "auto"', () => {
  const ask = (sdk: ReturnType<typeof fakeSdk>, parts = request.parts) =>
    createCopilotModel({ model: "auto", load: sdk.load }).complete({ ...request, parts });

  it("lets Copilot choose, sends all the images in one and tells which model answered", async () => {
    const sdk = fakeSdk("{}", { listModels: vi.fn(async () => []) }, { model: "flash", vision: true });
    expect(await ask(sdk)).toEqual({ text: "{}", model: "flash" });
    expect(sdk.client.createSession).toHaveBeenCalledWith(expect.objectContaining({ model: "auto" }));
    const [[message]] = sdk.sendAndWait.mock.calls as unknown as [
      [{ prompt: string; attachments: unknown[] }],
    ];
    expect(message.attachments).toHaveLength(1);
    expect(message.prompt).toContain(
      "Image 1. From left to right: Region — baseline | Region — actual\nGrey bands separate the pictures",
    );
    expect(message.prompt).not.toContain("diff pictures");
    expect(sdk.client.listModels).not.toHaveBeenCalled();
  });

  it("does not use the answer of a model that cannot see the images", async () => {
    await expect(ask(fakeSdk("{}", {}, { model: "blind", vision: false }))).rejects.toThrow(
      'github-copilot: Copilot chose "blind", which cannot see images: answer not used',
    );
  });

  it("looks for the model in the list when Copilot does not describe it, and doubts what nobody confirms", async () => {
    expect(await ask(fakeSdk("{}", {}, { model: "sees" }))).toEqual({ text: "{}", model: "sees" });
    await expect(ask(fakeSdk("{}", {}, { model: "blind" }))).rejects.toThrow("cannot see images");
    await expect(ask(fakeSdk("{}", { listModels: async () => [] }, { model: "new" }))).rejects.toThrow(
      'Copilot chose "new", which may not see images (Copilot does not say): answer not used',
    );
  });

  it("says that the pictures of the differences are missing", async () => {
    const sdk = fakeSdk("{}", {}, { model: "flash", vision: true });
    await ask(sdk, [...request.parts, image("Region — diff (red = changed pixels)")]);
    const [[message]] = sdk.sendAndWait.mock.calls as unknown as [[{ prompt: string }]];
    expect(message.prompt).toContain(
      "There are no diff pictures: compare each baseline with its actual screenshot.",
    );
    expect(message.prompt).not.toContain("red = changed");
  });

  it("does not need vision for a question without images", async () => {
    const text = [{ type: "text" as const, text: "Hello" }];
    expect(await ask(fakeSdk("Hi", {}, { model: "blind", vision: false }), text)).toEqual({
      text: "Hi",
      model: "blind",
    });
  });
});

describe("sdkLoadError", () => {
  it("asks to install the SDK only when it is missing", () => {
    const from = "imported from /app/node_modules/eyeshine/dist/x.mjs";
    expect(sdkLoadError(new Error(`Cannot find package '@microsoft/copilot-sdk' ${from}`)).message).toBe(
      "github-copilot: install the SDK first: npm install --save-dev @microsoft/copilot-sdk",
    );
    const broken = "Cannot find module '/app/node_modules/@microsoft/copilot-sdk/dist/index.js'";
    expect(sdkLoadError(new Error(broken)).message).toBe(`github-copilot: the SDK does not load: ${broken}`);
  });
});

describe("imageLimit", () => {
  it("is the limit of the model, or none", () => {
    expect(imageLimit(MODELS, "sees")).toBe(5);
    expect(imageLimit([model("free", true)], "free")).toBe(Number.POSITIVE_INFINITY);
  });

  it("explains why a model cannot be used", () => {
    expect(() => imageLimit(MODELS, "nope")).toThrow(
      '"nope" is not available to this account. Models that can see images: sees',
    );
    expect(() => imageLimit(MODELS, "off")).toThrow('"off" is not available to this account');
    expect(() => imageLimit([], "sees")).toThrow(
      'Copilot does not let this account choose a model (the free plan does not); use model: "auto"',
    );
  });
});

describe("fitImages", () => {
  const rescue = [
    ...[1, 2].flatMap((n) => ["baseline", "actual", "diff"].map((kind) => image(`Area ${n} — ${kind}`))),
    image("Overview — baseline (left), actual (right)", picture(10, 3, 0)),
  ];
  const sizes = (images: { png: Uint8Array }[]) =>
    images.map(({ png }) => {
      const { width, height } = decodePng(png);
      return [width, height];
    });

  it("leaves them alone when they fit", () => {
    expect(fitImages(rescue, 7)).toEqual(rescue);
  });

  it("leaves out the pictures of the differences first", () => {
    expect(fitImages(rescue, 5).map((packed) => packed.label)).toEqual([
      "Area 1 — baseline",
      "Area 1 — actual",
      "Area 2 — baseline",
      "Area 2 — actual",
      "Overview — baseline (left), actual (right)",
    ]);
  });

  it("puts the images of each area side by side", () => {
    const packed = fitImages(rescue, 3);
    expect(sizes(packed)).toEqual([
      [24, 2],
      [24, 2],
      [10, 3],
    ]);
    expect(packed[0]?.label).toBe("From left to right: Area 1 — baseline | Area 1 — actual");
  });

  it("stacks the areas, on grey, when the model accepts fewer images than areas", () => {
    const packed = fitImages(rescue, 1);
    expect(sizes(packed)).toEqual([[24, 39]]);
    const { data, width } = decodePng(packed[0]?.png ?? new Uint8Array());
    const between = (x: number, y: number) =>
      Array.from(data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4));
    expect([between(10, 0), between(0, 10)]).toEqual([
      [128, 128, 128, 255],
      [128, 128, 128, 255],
    ]);
    expect(packed[0]?.label).toBe(
      "Row 1, from left to right: Area 1 — baseline | Area 1 — actual; " +
        "Row 2, from left to right: Area 2 — baseline | Area 2 — actual; " +
        "Row 3, from left to right: Overview — baseline (left), actual (right)",
    );
    expect(fitImages(rescue, 2)).toHaveLength(2);
  });
});

describe("memorySessionFs", () => {
  it("behaves like a small file system", async () => {
    const fs = memorySessionFs();
    await fs.mkdir("/session/a", true);
    await fs.writeFile("/session/a/x", "1");
    await fs.appendFile("/session/a/x", "é");
    expect(await fs.readFile("/session/a/x")).toBe("1é");
    expect(await fs.stat("/session/a/x")).toMatchObject({ isFile: true, isDirectory: false, size: 3 });
    expect(await fs.readdir("/session")).toEqual(["a"]);
    expect(await fs.readdirWithTypes("/session/a")).toEqual([{ name: "x", type: "file" }]);
    await fs.rename("/session/a/x", "/session/a/y");
    expect([await fs.exists("/session/a/x"), await fs.exists("/session/a/y")]).toEqual([false, true]);
    await fs.rm("/session/a", true, false);
    expect([await fs.exists("/session/a"), await fs.exists("/session/a/y")]).toEqual([false, false]);
    await expect(fs.readFile("/session/a/y")).rejects.toMatchObject({ code: "ENOENT" });
  });
});
