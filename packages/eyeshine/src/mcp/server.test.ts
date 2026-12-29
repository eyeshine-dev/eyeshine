import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mcpMethods, SUPPORTED_VERSIONS, serveStdio } from "./server";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "eyeshine-mcp-server-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function session(messages: unknown[]): Promise<Array<Record<string, unknown>>> {
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks: string[] = [];
  output.on("data", (c: Buffer) => chunks.push(c.toString()));
  const done = serveStdio(
    mcpMethods({ rootDir: root, outputDir: ".eyeshine", regionsDir: "eyeshine/regions" }, "1.2.3"),
    input,
    output,
  );
  for (const m of messages) input.write(`${typeof m === "string" ? m : JSON.stringify(m)}\n`);
  input.end();
  await done;
  return chunks
    .join("")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

describe("MCP server", () => {
  it("negotiates the protocol version and lists read-only tools", async () => {
    const out = await session([
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } },
      },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      { jsonrpc: "2.0", id: 3, method: "ping" },
      "",
      { jsonrpc: "2.0", id: 4, method: "initialize", params: { protocolVersion: "1999-01-01" } },
    ]);
    expect(out).toHaveLength(4);
    expect(out[0]).toMatchObject({
      id: 1,
      result: {
        protocolVersion: "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "eyeshine", version: "1.2.3" },
      },
    });
    const listed = out[1]?.result as { tools: Array<{ name: string }> } | undefined;
    expect(listed?.tools.map((t) => t.name)).toEqual([
      "list_runs",
      "get_run",
      "get_check",
      "get_check_images",
      "suggest_regions",
    ]);
    expect(out[2]).toEqual({ jsonrpc: "2.0", id: 3, result: {} });
    expect(out[3]).toMatchObject({ result: { protocolVersion: SUPPORTED_VERSIONS[0] } });
  });

  it("calls tools and maps unknown tools to invalid params", async () => {
    const out = await session([
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_runs", arguments: {} } },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "approve", arguments: {} } },
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_runs", arguments: [] } },
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: {} },
    ]);
    expect(out[0]).toMatchObject({
      id: 1,
      result: { content: [{ type: "text", text: "No finalised runs." }] },
    });
    expect(out[1]).toEqual({
      jsonrpc: "2.0",
      id: 2,
      error: { code: -32602, message: "Unknown tool: approve" },
    });
    expect(out[2]).toMatchObject({ id: 3, error: { code: -32602 } });
    expect(out[3]).toMatchObject({ id: 4, error: { code: -32602 } });
  });
});
