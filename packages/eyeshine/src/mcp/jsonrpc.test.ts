import { describe, expect, it } from "vitest";
import { handleMessage, INVALID_PARAMS, JsonRpcError, type MethodHandler } from "./jsonrpc";

const calls: unknown[] = [];
const methods: Record<string, MethodHandler> = {
  echo: (params) => params,
  nothing: () => undefined,
  slow: async (params) => {
    await new Promise((r) => setTimeout(r, 5));
    return { got: params };
  },
  bad: () => {
    throw new JsonRpcError(INVALID_PARAMS, "Invalid params: x", { field: "x" });
  },
  plain: () => {
    throw new JsonRpcError(-32001, "Custom");
  },
  boom: () => {
    throw new Error("disk full");
  },
  weird: () => {
    throw "text";
  },
  notify: (params) => {
    calls.push(params);
    throw new Error("ignored");
  },
};

const send = async (message: unknown) => {
  const out = await handleMessage(typeof message === "string" ? message : JSON.stringify(message), methods);
  return out === null ? null : (JSON.parse(out) as Record<string, unknown>);
};

describe("handleMessage", () => {
  it("answers requests", async () => {
    expect(await send({ jsonrpc: "2.0", id: 1, method: "echo", params: { a: 1 } })).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: { a: 1 },
    });
    expect(await send({ jsonrpc: "2.0", id: "x", method: "nothing" })).toEqual({
      jsonrpc: "2.0",
      id: "x",
      result: {},
    });
    expect(await send({ jsonrpc: "2.0", id: 0, method: "slow" })).toEqual({
      jsonrpc: "2.0",
      id: 0,
      result: {},
    });
    const raw = await handleMessage(
      JSON.stringify({ jsonrpc: "2.0", id: 2, method: "echo", params: ["a\nb"] }),
      methods,
    );
    expect(raw).not.toContain("\n");
  });

  it("maps handler errors", async () => {
    expect(await send({ jsonrpc: "2.0", id: 3, method: "bad" })).toEqual({
      jsonrpc: "2.0",
      id: 3,
      error: { code: -32602, message: "Invalid params: x", data: { field: "x" } },
    });
    expect(await send({ jsonrpc: "2.0", id: 4, method: "plain" })).toEqual({
      jsonrpc: "2.0",
      id: 4,
      error: { code: -32001, message: "Custom" },
    });
    expect(await send({ jsonrpc: "2.0", id: 5, method: "boom" })).toEqual({
      jsonrpc: "2.0",
      id: 5,
      error: { code: -32603, message: "Internal error: disk full" },
    });
    expect(await send({ jsonrpc: "2.0", id: 6, method: "weird" })).toMatchObject({
      error: { code: -32603, message: "Internal error: text" },
    });
    expect(await send({ jsonrpc: "2.0", id: 7, method: "missing" })).toEqual({
      jsonrpc: "2.0",
      id: 7,
      error: { code: -32601, message: "Method not found: missing" },
    });
  });

  it("rejects malformed messages", async () => {
    expect(await send("{oops")).toEqual({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Parse error" },
    });
    const invalid = { code: -32600, message: "Invalid Request" };
    expect(await send([{ jsonrpc: "2.0", id: 1, method: "echo" }])).toEqual({
      jsonrpc: "2.0",
      id: null,
      error: invalid,
    });
    expect(await send("42")).toEqual({ jsonrpc: "2.0", id: null, error: invalid });
    expect(await send({ jsonrpc: "1.0", id: 9, method: "echo" })).toEqual({
      jsonrpc: "2.0",
      id: 9,
      error: invalid,
    });
    expect(await send({ jsonrpc: "2.0", id: "k", method: 5 })).toEqual({
      jsonrpc: "2.0",
      id: "k",
      error: invalid,
    });
    expect(await send({ jsonrpc: "2.0", id: null, method: "echo" })).toEqual({
      jsonrpc: "2.0",
      id: null,
      error: invalid,
    });
    expect(await send({ jsonrpc: "2.0", id: { a: 1 }, method: "echo" })).toEqual({
      jsonrpc: "2.0",
      id: null,
      error: invalid,
    });
  });

  it("runs notifications without answering", async () => {
    expect(await send({ jsonrpc: "2.0", method: "notify", params: { n: 1 } })).toBeNull();
    expect(calls).toEqual([{ n: 1 }]);
    expect(await send({ jsonrpc: "2.0", method: "notifications/unknown" })).toBeNull();
  });
});
