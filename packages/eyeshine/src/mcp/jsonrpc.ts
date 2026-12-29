// JSON-RPC 2.0 message handling for the MCP stdio server (one JSON message per line).

export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
export const INTERNAL_ERROR = -32603;

/** An error with a JSON-RPC code, thrown by method handlers. */
export class JsonRpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
    this.name = "JsonRpcError";
  }
}

export type MethodHandler = (params: unknown) => Promise<unknown> | unknown;

/**
 * Handles one incoming line and returns the response line (a single-line JSON.stringify result) or null when no
 * response is due.
 *
 * - invalid JSON → `{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}`
 * - a value that is not a plain object (arrays included: batches are not supported), `jsonrpc !== "2.0"`, a missing or
 *   non-string `method`, or an `id` present but not a string or a number (null included) → error -32600
 *   "Invalid Request", with `id` echoed when it is a string or a number, else null
 * - notification (no `id` key): the handler runs when it exists (errors are swallowed); returns null
 * - unknown method → -32601 `Method not found: <method>`
 * - handler throws JsonRpcError → its code and message (`data` included only when defined)
 * - handler throws anything else → -32603 `Internal error: <message>` (message of an Error, else String(value))
 * - success → `{"jsonrpc":"2.0","id":<id>,"result":<result>}` where an undefined result becomes `{}`
 * Handlers receive `params` as given (undefined when absent).
 */
export async function handleMessage(
  line: string,
  methods: Readonly<Record<string, MethodHandler>>,
): Promise<string | null> {
  const respond = (
    id: string | number | null,
    body: { result: unknown } | { error: { code: number; message: string; data?: unknown } },
  ): string => JSON.stringify({ jsonrpc: "2.0", id, ...body });

  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return respond(null, { error: { code: PARSE_ERROR, message: "Parse error" } });
  }

  if (typeof message !== "object" || message === null || Array.isArray(message)) {
    return respond(null, { error: { code: INVALID_REQUEST, message: "Invalid Request" } });
  }

  const m = message as Record<string, unknown>;
  const validId = typeof m.id === "string" || typeof m.id === "number";
  const echoId = validId ? (m.id as string | number) : null;
  const hasId = "id" in m;

  if (m.jsonrpc !== "2.0" || typeof m.method !== "string" || (hasId && !validId)) {
    return respond(echoId, { error: { code: INVALID_REQUEST, message: "Invalid Request" } });
  }

  const method = m.method;

  if (!hasId) {
    const handler = Object.hasOwn(methods, method) ? methods[method] : undefined;
    if (handler !== undefined) {
      try {
        await handler(m.params);
      } catch {
        /* notifications never answer */
      }
    }
    return null;
  }

  const handler = Object.hasOwn(methods, method) ? methods[method] : undefined;
  if (handler === undefined) {
    return respond(echoId, {
      error: { code: METHOD_NOT_FOUND, message: `Method not found: ${method}` },
    });
  }

  try {
    const result = await handler(m.params);
    return respond(echoId, { result: result === undefined ? {} : result });
  } catch (error) {
    if (error instanceof JsonRpcError) {
      return respond(echoId, {
        error: {
          code: error.code,
          message: error.message,
          ...(error.data !== undefined ? { data: error.data } : {}),
        },
      });
    }
    return respond(echoId, {
      error: {
        code: INTERNAL_ERROR,
        message: `Internal error: ${error instanceof Error ? error.message : String(error)}`,
      },
    });
  }
}
