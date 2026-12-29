// Asks a vision model for one verdict: cache lookup, request, tolerant parsing, timing and failure capture.
// Model failures never throw: they become verdicts with `error`, which never change a result.
import type { AiAnswer, AiVerdict } from "../core/schema/ai";
import { parseAiAnswer } from "./answer";
import { type VerdictCache, verdictCacheKey } from "./cache";
import { AI_ANSWER_JSON_SCHEMA } from "./prompts";
import type { ContentPart, VisionModel } from "./types";

export interface JudgeRequest {
  kind: AiVerdict["kind"];
  target?: AiVerdict["target"];
  system: string;
  prompt: string;
  /** Labelled evidence images, sent after the prompt. */
  evidence: ContentPart[];
  /** Identity of what is judged (VisionRequest.evidenceKey): used in the cache key instead of the images. */
  evidenceKey?: string;
}

export interface JudgeContext {
  model: VisionModel;
  cache?: VerdictCache | null;
  signal?: AbortSignal;
  /** Maximum answer tokens. Default 600. */
  maxTokens?: number;
  /** Clock in ms (tests). Default `performance.now`. */
  now?: () => number;
}

export interface Judgement {
  verdict: AiVerdict;
  /** The validated answer; null when the request failed or the answer was invalid. */
  answer: AiAnswer | null;
}

function errorMessage(error: unknown): string {
  const text =
    error instanceof Error
      ? `${error.name === "Error" ? "" : `${error.name}: `}${error.message}`
      : String(error);
  return text.replace(/\s+/g, " ").trim().slice(0, 300);
}

/**
 * What a verdict says about its request. The cache key covers kind, provider, model, the full prompt (system + request)
 * and what is judged: `evidenceKey`, or every image when there is none.
 */
function identify({ model }: JudgeContext, req: JudgeRequest) {
  const images = req.evidence.flatMap((part) => (part.type === "image" ? [part.png] : []));
  const cacheKey = verdictCacheKey({
    kind: req.kind,
    provider: model.provider,
    model: model.model,
    prompt: `${req.system}\n\n${req.prompt}`,
    ...(model.temperature !== undefined ? { temperature: model.temperature } : {}),
    images: req.evidenceKey !== undefined ? [new TextEncoder().encode(req.evidenceKey)] : images,
  });
  return {
    kind: req.kind,
    ...(req.target ? { target: req.target } : {}),
    provider: model.provider,
    model: model.model,
    cacheKey,
  };
}

/** The verdict in the cache, without asking the model; null when there is none. */
export async function recall(ctx: JudgeContext, req: JudgeRequest): Promise<Judgement | null> {
  const base = identify(ctx, req);
  const hit = ctx.cache ? await ctx.cache.get(base.cacheKey) : null;
  if (hit === null) return null;
  return { verdict: { ...base, model: hit.model, ...hit.answer, cached: true }, answer: hit.answer };
}

/** Asks for one verdict, unless it is in the cache. */
export async function judge(ctx: JudgeContext, req: JudgeRequest): Promise<Judgement> {
  const known = await recall(ctx, req);
  if (known !== null) return known;
  const { model } = ctx;
  const base = identify(ctx, req);
  const { cacheKey } = base;
  const now = ctx.now ?? (() => performance.now());
  const started = now();
  let answer: AiAnswer;
  let answeredBy = model.model;
  try {
    const response = await model.complete({
      system: req.system,
      ...(req.evidenceKey !== undefined ? { evidenceKey: req.evidenceKey } : {}),
      parts: [{ type: "text", text: req.prompt }, ...req.evidence],
      responseSchema: AI_ANSWER_JSON_SCHEMA,
      temperature: 0,
      maxTokens: ctx.maxTokens ?? 600,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
    answer = parseAiAnswer(response.text);
    answeredBy = response.model ?? model.model;
  } catch (error) {
    const message = errorMessage(error);
    return {
      verdict: {
        ...base,
        explanation: `AI request failed: ${message}`,
        cached: false,
        latencyMs: Math.max(0, Math.round(now() - started)),
        error: message,
      },
      answer: null,
    };
  }
  const latencyMs = Math.max(0, Math.round(now() - started));
  if (ctx.cache) await ctx.cache.set({ key: cacheKey, answer, provider: model.provider, model: answeredBy });
  return { verdict: { ...base, model: answeredBy, ...answer, cached: false, latencyMs }, answer };
}

/** True when an answer accepts the difference with enough confidence. */
export function accepts(answer: AiAnswer | null, minConfidence: number): boolean {
  return answer?.equivalent === true && answer.confidence >= minConfidence;
}

/** Runs at most `concurrency` tasks at a time (FIFO). */
export function createLimiter(concurrency: number): <T>(task: () => Promise<T>) => Promise<T> {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError(`Concurrency must be a positive integer, got ${concurrency}`);
  }
  let active = 0;
  const queue: Array<() => void> = [];
  const next = () => {
    if (active >= concurrency) return;
    const start = queue.shift();
    if (start) start();
  };
  return <T>(task: () => Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      queue.push(() => {
        active++;
        task()
          .then(resolve, reject)
          .finally(() => {
            active--;
            next();
          });
      });
      next();
    });
}
