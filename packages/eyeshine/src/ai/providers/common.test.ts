import { describe, expect, it } from "vitest";
import { expandLabels, postJson, toBase64, trimBaseURL } from "./common";

function fakeFetch(responses: Array<Response | Error>): {
  fetch: typeof fetch;
  bodies: unknown[];
  inits: RequestInit[];
} {
  const bodies: unknown[] = [];
  const inits: RequestInit[] = [];
  const fn = (async (_url: string | URL | Request, init?: RequestInit) => {
    inits.push(init ?? {});
    bodies.push(JSON.parse(String(init?.body ?? "null")));
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { fetch: fn, bodies, inits };
}

describe("helpers", () => {
  it("encodes base64, expands labels and trims base URLs", () => {
    expect(toBase64(new Uint8Array([137, 80, 78, 71]))).toBe("iVBORw==");
    const png = new Uint8Array([1]);
    expect(
      expandLabels([
        { type: "text", text: "a" },
        { type: "image", png, label: "L" },
        { type: "image", png },
      ]),
    ).toEqual([
      { type: "text", text: "a" },
      { type: "text", text: "L" },
      { type: "image", png, label: "L" },
      { type: "image", png },
    ]);
    expect(trimBaseURL("http://x/v1//")).toBe("http://x/v1");
  });
});

describe("postJson", () => {
  const request = { label: "test", url: "http://x/api", headers: { "x-key": "k" }, body: { a: 1 } };

  it("posts JSON with merged headers and returns the parsed answer", async () => {
    const { fetch, bodies, inits } = fakeFetch([new Response('{"ok":true}', { status: 200 })]);
    expect(await postJson({ model: "m", fetch, headers: { "x-extra": "e" } }, request)).toEqual({ ok: true });
    expect(bodies).toEqual([{ a: 1 }]);
    const headers = new Headers(inits[0]?.headers);
    expect([headers.get("content-type"), headers.get("x-key"), headers.get("x-extra")]).toEqual([
      "application/json",
      "k",
      "e",
    ]);
    expect(inits[0]?.method).toBe("POST");
    expect(inits[0]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("retries network errors, 429 and 5xx, then gives up with the label", async () => {
    const ok = fakeFetch([
      new TypeError("fetch failed"),
      new Response("", { status: 429 }),
      new Response("{}", { status: 200 }),
    ]);
    expect(await postJson({ model: "m", fetch: ok.fetch, retryDelayMs: 0 }, request)).toEqual({});
    expect(ok.bodies).toHaveLength(3);

    const down = fakeFetch([
      new Response("down", { status: 502 }),
      new Response("x".repeat(400), { status: 502 }),
    ]);
    await expect(
      postJson({ model: "m", fetch: down.fetch, retries: 1, retryDelayMs: 0 }, request),
    ).rejects.toThrow(`test HTTP 502: ${"x".repeat(300)}`);
  });

  it("does not retry other client errors", async () => {
    const { fetch, bodies } = fakeFetch([new Response("nope", { status: 403 })]);
    await expect(postJson({ model: "m", fetch, retryDelayMs: 0 }, request)).rejects.toThrow(
      "test HTTP 403: nope",
    );
    expect(bodies).toHaveLength(1);
  });

  it("sends the bodies returned by onBadRequest until there is no other", async () => {
    const answers = ["no temperature", "no max_tokens", "still bad"];
    const { fetch, bodies } = fakeFetch(answers.map((text) => new Response(text, { status: 400 })));
    const others = [{ a: 2 }, { a: 3 }];
    const seen: string[] = [];
    const call = postJson(
      { model: "m", fetch, retries: 0 },
      {
        ...request,
        onBadRequest: (text) => {
          seen.push(text);
          return others.shift();
        },
      },
    );
    await expect(call).rejects.toThrow("test HTTP 400: still bad");
    expect(bodies).toEqual([{ a: 1 }, { a: 2 }, { a: 3 }]);
    expect(seen).toEqual(answers);
  });

  it("stops at once when the caller aborts", async () => {
    const controller = new AbortController();
    let calls = 0;
    const fetch = (async () => {
      calls++;
      controller.abort();
      throw new DOMException("aborted", "AbortError");
    }) as typeof globalThis.fetch;
    await expect(
      postJson({ model: "m", fetch, retryDelayMs: 0 }, { ...request, signal: controller.signal }),
    ).rejects.toThrow();
    expect(calls).toBe(1);
  });
});
