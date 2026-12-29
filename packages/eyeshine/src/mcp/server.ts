// MCP server of eyeshine (`eyeshine mcp`): read-only tools over the run store, on stdio (one JSON-RPC message per
// line). Lifecycle: `initialize` / `notifications/initialized` (protocol versions 2025-03-26 to 2025-11-25); requests
// sent without the handshake are served too. There are no decision tools (DECISIONS.md D-020).
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { handleMessage, INVALID_PARAMS, JsonRpcError, type MethodHandler } from "./jsonrpc";
import { callTool, TOOLS, type ToolContext, UnknownToolError } from "./tools";

/** Supported protocol versions, newest first. */
export const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;

const INSTRUCTIONS =
  "Read-only access to eyeshine visual-test runs. Start with list_runs, then get_run for the checks that need " +
  "attention, get_check and get_check_images to inspect one, and suggest_regions to propose region rules for " +
  "legitimate dynamic content. Approving, rejecting or updating baselines is reserved for people: point the user to " +
  "`eyeshine ui` or `eyeshine approve`.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** JSON-RPC methods of the MCP server. */
export function mcpMethods(ctx: ToolContext, version: string): Record<string, MethodHandler> {
  return {
    initialize: (params) => {
      const requested = isRecord(params) ? params.protocolVersion : undefined;
      const protocolVersion =
        typeof requested === "string" && (SUPPORTED_VERSIONS as readonly string[]).includes(requested)
          ? requested
          : SUPPORTED_VERSIONS[0];
      return {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "eyeshine", title: "eyeshine visual testing", version },
        instructions: INSTRUCTIONS,
      };
    },
    "notifications/initialized": () => undefined,
    "notifications/cancelled": () => undefined,
    ping: () => ({}),
    "tools/list": () => ({ tools: TOOLS }),
    "tools/call": async (params) => {
      if (!isRecord(params) || typeof params.name !== "string") {
        throw new JsonRpcError(INVALID_PARAMS, "Invalid params: tools/call needs a tool name");
      }
      if (params.arguments !== undefined && !isRecord(params.arguments)) {
        throw new JsonRpcError(INVALID_PARAMS, "Invalid params: arguments must be an object");
      }
      try {
        return await callTool(ctx, params.name, params.arguments);
      } catch (error) {
        if (error instanceof UnknownToolError) throw new JsonRpcError(INVALID_PARAMS, error.message);
        throw error;
      }
    },
  };
}

/**
 * Serves JSON-RPC messages from `input` (one per line) and writes responses to `output`, in order. Resolves when the
 * input ends. Nothing but protocol messages is written to `output`.
 */
export async function serveStdio(
  methods: Readonly<Record<string, MethodHandler>>,
  input: Readable = process.stdin,
  output: Writable = process.stdout,
): Promise<void> {
  const lines = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY });
  for await (const line of lines) {
    if (line.trim() === "") continue;
    const response = await handleMessage(line, methods);
    if (response !== null) output.write(`${response}\n`);
  }
}
