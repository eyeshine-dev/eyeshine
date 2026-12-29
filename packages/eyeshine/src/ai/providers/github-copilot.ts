// Provider for GitHub Copilot, through its official SDK. The SDK brings a program of about 250 MB that signs in and talks
// to Copilot, so it is an optional peer dependency, loaded only when this provider is used.
import { tmpdir } from "node:os";
import { posix } from "node:path";
import type {
  CopilotClient,
  CopilotClientOptions,
  Model,
  RuntimeConnection,
  SessionFsProvider,
} from "@microsoft/copilot-sdk";
import { composeHorizontal, composeVertical } from "../../engine/diff-image";
import { decodePng, encodePng } from "../../engine/image";
import type { ContentPart, VisionModel, VisionRequest, VisionResponse } from "../types";
import { toBase64 } from "./common";

const LABEL = "github-copilot";

/** The part of the SDK that is used. */
export interface CopilotSdk {
  CopilotClient: new (
    options: CopilotClientOptions,
  ) => Pick<CopilotClient, "start" | "stop" | "forceStop" | "getAuthStatus" | "listModels" | "createSession">;
  RuntimeConnection: Pick<typeof RuntimeConnection, "forSpawnedStdio">;
}

export interface CopilotOptions {
  /** Model id, as Copilot names it, or "auto": Copilot chooses it for each question (the free plan only allows that). */
  model: string;
  /** GitHub token. Without it, the SDK finds the session of the user (see the README of eyeshine). */
  token?: string;
  /** Limit of the whole request, in ms. Default 60000. */
  timeoutMs?: number;
  /** Loads the SDK (tests). */
  load?: () => Promise<CopilotSdk>;
}

type ImagePart = Extract<ContentPart, { type: "image" }>;

/** The error of loading the SDK. Only a missing SDK asks to install it: a broken installation says what is wrong. */
export function sdkLoadError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  const missing = message.startsWith("Cannot find package '@microsoft/copilot-sdk'");
  return new Error(
    missing
      ? `${LABEL}: install the SDK first: npm install --save-dev @microsoft/copilot-sdk`
      : `${LABEL}: the SDK does not load: ${message}`,
    { cause: error },
  );
}

async function loadSdk(): Promise<CopilotSdk> {
  try {
    return await import("@microsoft/copilot-sdk");
  } catch (error) {
    throw sdkLoadError(error);
  }
}

/** Files of a Copilot session, kept in memory: a question and its answer must leave nothing in the user's home. */
export function memorySessionFs(): SessionFsProvider {
  const files = new Map<string, string>();
  const folders = new Set(["/"]);
  const created = new Date().toISOString();
  const missing = (path: string) => Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
  const children = (path: string) =>
    [...files.keys(), ...folders].filter((entry) => entry !== path && posix.dirname(entry) === path);
  return {
    async readFile(path) {
      const content = files.get(path);
      if (content === undefined) throw missing(path);
      return content;
    },
    async writeFile(path, content) {
      files.set(path, content);
    },
    async appendFile(path, content) {
      files.set(path, (files.get(path) ?? "") + content);
    },
    async exists(path) {
      return files.has(path) || folders.has(path);
    },
    async stat(path) {
      if (!files.has(path) && !folders.has(path)) throw missing(path);
      const size = Buffer.byteLength(files.get(path) ?? "");
      return {
        isFile: files.has(path),
        isDirectory: folders.has(path),
        size,
        mtime: created,
        birthtime: created,
      };
    },
    async mkdir(path) {
      for (let folder = path; folder !== posix.dirname(folder); folder = posix.dirname(folder))
        folders.add(folder);
    },
    async readdir(path) {
      return children(path).map((entry) => posix.basename(entry));
    },
    async readdirWithTypes(path) {
      return children(path).map((entry) => ({
        name: posix.basename(entry),
        type: files.has(entry) ? ("file" as const) : ("directory" as const),
      }));
    },
    async rm(path) {
      for (const entries of [files, folders])
        for (const entry of [...entries.keys()])
          if (entry === path || entry.startsWith(`${path}/`)) entries.delete(entry);
    },
    async rename(from, to) {
      const content = files.get(from);
      if (content === undefined) throw missing(from);
      files.set(to, content);
      files.delete(from);
    },
  };
}

/** "Area 1 — baseline" → "Area 1": the images of one area share what comes before the dash. */
const areaOf = (image: ImagePart) => image.label?.split(" — ")[0];

/** Space between the images that share one, in a grey that is told from the pages: with white it looked like a page. */
const GAP = 16;
const GREY = [128, 128, 128] as const;

/**
 * At most `max` images. Copilot models take few images per question (some, only one) and a rescue has up to 13. When
 * there are too many, the optional ones (the pictures of the differences) are left out: next to the screenshots, models
 * took their white background for the new version of the page. If there are still too many, the images of each area go side by side in a row; if that is not enough, rows are stacked, on a
 * grey canvas. The label of the result says what is where.
 */
export function fitImages(images: readonly ImagePart[], max: number): ImagePart[] {
  if (images.length <= max) return [...images];
  const needed = images.filter((image) => !image.optional);
  if (needed.length <= max) return needed;
  const rows: ImagePart[][] = [];
  for (const image of needed) {
    const row = rows.at(-1);
    if (row?.[0] && areaOf(row[0]) !== undefined && areaOf(row[0]) === areaOf(image)) row.push(image);
    else rows.push([image]);
  }
  const perImage = Math.ceil(rows.length / Math.max(1, max));
  const packed: ImagePart[] = [];
  for (let i = 0; i < rows.length; i += perImage) {
    const group = rows.slice(i, i + perImage);
    const stacked = composeVertical(
      group.map((row) =>
        composeHorizontal(
          row.map((image) => decodePng(image.png)),
          GAP,
          GREY,
        ),
      ),
      GAP,
      GREY,
    );
    const names = group.map((row) => row.map((image) => image.label ?? "image").join(" | "));
    const label =
      names.length === 1
        ? `From left to right: ${names[0]}`
        : names.map((name, n) => `Row ${n + 1}, from left to right: ${name}`).join("; ");
    packed.push({ type: "image", png: encodePng(stacked), label });
  }
  return packed;
}

/**
 * What each attached image is, for the prompt: the SDK takes a name for an attachment, but the model never sees it.
 * `given` are the images of the request, before fitImages.
 */
function captions(attached: readonly ImagePart[], given: readonly ImagePart[]): string[] {
  if (attached.length === 0) return [];
  const lines = ["Attached images:"];
  for (const [i, { label }] of attached.entries()) lines.push(`Image ${i + 1}. ${label ?? "No description"}`);
  if (attached.some((image) => !given.includes(image)))
    lines.push("Grey bands separate the pictures that share an image; they are not part of any screenshot.");
  if (given.some((image) => image.optional) && !attached.some((image) => image.optional))
    lines.push("There are no diff pictures: compare each baseline with its actual screenshot.");
  return [lines.join("\n")];
}

/**
 * Images per question that `model` accepts.
 * @throws {Error} when the account cannot use the model, or the model cannot see images: Copilot would drop them and
 *   the model would answer about pictures that it never received. The message lists the models that can.
 */
export function imageLimit(models: readonly Model[], model: string): number {
  if (models.length === 0) {
    throw new Error(
      `${LABEL}: Copilot does not let this account choose a model (the free plan does not); use model: "auto"`,
    );
  }
  const sees = (m: Model) => m.capabilities.supports?.vision === true;
  const usable = models.filter((m) => m.policy?.state !== "disabled");
  const found = usable.find((m) => m.id === model);
  if (found && sees(found))
    return found.capabilities.limits?.vision?.max_prompt_images || Number.POSITIVE_INFINITY;
  const problem = found ? `"${model}" cannot see images` : `"${model}" is not available to this account`;
  const others = usable.filter(sees).map((m) => m.id);
  throw new Error(`${LABEL}: ${problem}. Models that can see images: ${others.join(", ") || "none"}`);
}

/**
 * Creates a VisionModel that asks GitHub Copilot.
 *
 * - Every request starts the SDK's program, opens a session, asks once and stops it (about 50 ms more than the answer),
 *   so requests share nothing and no process is left behind.
 * - The session is only a model: no tools, no instructions or settings of the user or the project (mode "empty", a
 *   temporary working directory), and `request.system` replaces the prompt of Copilot's agent.
 * - Images are packed with fitImages when the model accepts fewer, and the prompt says what each one is (captions).
 * - With the model "auto", Copilot says which one it chose when the question is already on its way. All the images go in
 *   one, which every model accepts, and the answer is only used when Copilot confirms that the model sees images: an
 *   answer about pictures never seen could accept a regression. The response carries the name of that model.
 * - `temperature`, `maxTokens` and `responseSchema` have no equivalent in the SDK: the prompt already asks for JSON.
 *
 * Errors start with "github-copilot: ": SDK not installed, not signed in, model without vision (imageLimit), empty
 * answer, `no answer after <n> ms`, or the message of the SDK.
 */
export function createCopilotModel(options: CopilotOptions): VisionModel {
  const timeoutMs = options.timeoutMs ?? 60_000;
  const isAuto = options.model === "auto";
  let limit: number | undefined;

  async function ask(
    client: InstanceType<CopilotSdk["CopilotClient"]>,
    request: VisionRequest,
  ): Promise<VisionResponse> {
    await client.start();
    if (!(await client.getAuthStatus()).isAuthenticated) {
      throw new Error(
        `${LABEL}: not signed in. Sign in with "copilot" or "gh auth login", or set COPILOT_GITHUB_TOKEN`,
      );
    }
    limit ??= isAuto ? 1 : imageLimit(await client.listModels(), options.model);
    const session = await client.createSession({
      model: options.model,
      systemMessage: { mode: "replace", content: request.system },
      tools: { availableTools: [] },
      state: { infiniteSessions: { enabled: false }, createSessionFsProvider: memorySessionFs },
      github: { telemetryEnabled: false },
    });
    let chosen: { model?: string; modelInfo?: Pick<Model, "capabilities"> } = {};
    session.on((event) => {
      // Not in the types of the SDK, hence the fallback to listModels and the error when nothing confirms it.
      if ((event.type as string) === "model.model_call_started") chosen = event.data as typeof chosen;
    });
    const images = request.parts.filter((part) => part.type === "image");
    const texts = request.parts.filter((part) => part.type === "text");
    const attached = fitImages(images, limit);
    const answer = await session.sendAndWait(
      {
        prompt: [...texts.map((part) => part.text), ...captions(attached, images)].join("\n\n"),
        attachments: attached.map(({ png }) => ({
          type: "blob" as const,
          data: toBase64(png),
          mimeType: "image/png",
        })),
      },
      timeoutMs,
    );
    const { content = "", model = chosen.model } = answer?.data ?? {};
    if (!isAuto) return { text: content };
    if (images.length > 0) {
      const vision =
        chosen.modelInfo?.capabilities.supports?.vision ??
        (await client.listModels()).find((m) => m.id === model)?.capabilities.supports?.vision;
      if (vision !== true) {
        const why = vision === false ? "cannot see images" : "may not see images (Copilot does not say)";
        throw new Error(
          `${LABEL}: Copilot chose "${model ?? "an unknown model"}", which ${why}: answer not used`,
        );
      }
    }
    return { text: content, ...(model !== undefined ? { model } : {}) };
  }

  async function complete(request: VisionRequest): Promise<VisionResponse> {
    const { CopilotClient, RuntimeConnection } = await (options.load ?? loadSdk)();
    const client = new CopilotClient({
      mode: "empty",
      // By default the SDK loads its native code into this process, where a crash would take the test runner with it.
      runtime: RuntimeConnection.forSpawnedStdio({ workingDirectory: tmpdir() }),
      sessionFs: { initialCwd: "/", sessionStatePath: "/session", conventions: "posix" },
      observability: { logLevel: "none" },
      ...(options.token !== undefined ? { github: { token: options.token, useLoggedInUser: false } } : {}),
    });
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
    const stopped = new Promise<never>((_, reject) => {
      const stop = () =>
        reject(timeout.aborted ? new Error(`${LABEL}: no answer after ${timeoutMs} ms`) : signal.reason);
      if (signal.aborted) stop();
      else signal.addEventListener("abort", stop, { once: true });
    });
    try {
      const response = await Promise.race([ask(client, request), stopped]);
      await client.stop();
      if (response.text === "") throw new Error(`${LABEL}: empty response`);
      return response;
    } catch (error) {
      // A request that fails or takes too long must not leave its program running.
      await client.forceStop().catch(() => undefined);
      if (request.signal?.aborted || (error instanceof Error && error.message.startsWith(LABEL))) throw error;
      throw new Error(`${LABEL}: ${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
      });
    }
  }

  return { provider: LABEL, model: options.model, complete };
}
