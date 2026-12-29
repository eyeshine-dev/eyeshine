// Shared options and helpers for HTTP vision-model providers.
import type { ContentPart } from "../types";

export interface ProviderOptions {
  /** Model id sent to the provider. */
  model: string;
  /** API key (already resolved from the environment by the caller). */
  apiKey?: string;
  /** Base URL of the API (provider default when omitted). */
  baseURL?: string;
  /** Extra HTTP headers. */
  headers?: Record<string, string>;
  /** Sampling temperature chosen by the user: always sent. Without it, see defaultTemperature. */
  temperature?: number;
  /** Request timeout in ms. Default 60000. */
  timeoutMs?: number;
  /** Retries for network errors, HTTP 429 and HTTP 5xx. Default 2. */
  retries?: number;
  /** Base delay between retries in ms (doubled every retry). Default 500. */
  retryDelayMs?: number;
  /** fetch implementation (tests). Default globalThis.fetch. */
  fetch?: typeof fetch;
}

/** Base64 of bytes (no data-URL prefix). */
export function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
}

/** Expands every image part with a label into `[{ type: "text", text: label }, image]`. */
export function expandLabels(parts: readonly ContentPart[]): ContentPart[] {
  return parts.flatMap((part) =>
    part.type === "image" && part.label ? [{ type: "text" as const, text: part.label }, part] : [part],
  );
}

/** Removes trailing slashes from a base URL. */
export function trimBaseURL(url: string): string {
  return url.replace(/\/+$/, "");
}

export interface PostJsonRequest {
  /** Prefix of error messages, e.g. "openai-compatible". */
  label: string;
  url: string;
  /** Provider-specific headers; `content-type: application/json` is added first and `ProviderOptions.headers` last. */
  headers: Record<string, string>;
  /** Serialised with JSON.stringify. */
  body: unknown;
  /** Caller's abort signal. */
  signal?: AbortSignal;
  /**
   * Called for every HTTP 400 with the response text. Returning a body re-sends the request with it (this does not count
   * as a retry); returning undefined lets the error through. Each call must leave something out, so that it ends.
   */
  onBadRequest?: (responseText: string) => unknown;
}

/**
 * The temperature of a model: the one of the user or, without it, 0, for answers that repeat as much as possible. Many
 * reasoning models only take their own temperature and answer HTTP 400 to any other, also to 0. The default is not
 * worth failing for: `notice` remembers it, and requests go without it from then on. A value given by the user is never
 * dropped in silence: the error reaches them.
 */
export function defaultTemperature(options: Pick<ProviderOptions, "temperature">) {
  let supported = true;
  return {
    /** `{ temperature }`, or nothing once the model rejected the default. */
    of: (request: { temperature?: number }): { temperature?: number } => {
      if (options.temperature !== undefined) return { temperature: options.temperature };
      return supported ? { temperature: request.temperature ?? 0 } : {};
    },
    /** Reads the text of an HTTP 400. */
    notice: (responseText: string): void => {
      if (/temperature/i.test(responseText)) supported = false;
    },
  };
}

/**
 * Body of a request that adapts to the server: after an HTTP 400, `notice` reads the error, and the request is sent
 * again when `build` then gives another body. Comparing bodies, instead of remembering who saw the error first, lets
 * every request that was already on its way try again.
 */
export function adaptable(
  build: () => Record<string, unknown>,
  notice: (responseText: string) => void,
): Required<Pick<PostJsonRequest, "body" | "onBadRequest">> {
  let sent = build();
  return {
    body: sent,
    onBadRequest: (responseText) => {
      notice(responseText);
      const next = build();
      if (JSON.stringify(next) === JSON.stringify(sent)) return undefined;
      sent = next;
      return next;
    },
  };
}

function delay(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

/**
 * POSTs JSON and returns the parsed JSON answer.
 *
 * - Every attempt is aborted after `timeoutMs` (default 60000) or when `request.signal` aborts.
 * - Network errors (fetch rejects) and HTTP 429 / 5xx are retried up to `retries` times (default 2), waiting
 *   `retryDelayMs × 2^attempt` ms (default 500). A rejection after the caller's signal aborted is rethrown at once.
 * - Other non-2xx answers throw `Error("<label> HTTP <status>: <first 300 chars of the body>")`.
 */
export async function postJson(options: ProviderOptions, request: PostJsonRequest): Promise<unknown> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const retries = options.retries ?? 2;
  const retryDelayMs = options.retryDelayMs ?? 500;
  const timeoutMs = options.timeoutMs ?? 60_000;
  const headers = { "content-type": "application/json", ...request.headers, ...options.headers };
  let body = request.body;

  for (let attempt = 0; ; attempt++) {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await fetchImpl(request.url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      if (request.signal?.aborted || attempt >= retries) throw error;
      await delay(retryDelayMs * 2 ** attempt);
      continue;
    }
    if (response.ok) return (await response.json()) as unknown;

    const text = await response.text();
    if (response.status === 400 && request.onBadRequest) {
      const retryBody = request.onBadRequest(text);
      if (retryBody !== undefined) {
        body = retryBody;
        attempt--;
        continue;
      }
    }
    if ((response.status === 429 || response.status >= 500) && attempt < retries) {
      await delay(retryDelayMs * 2 ** attempt);
      continue;
    }
    throw new Error(`${request.label} HTTP ${response.status}: ${text.slice(0, 300)}`);
  }
}
