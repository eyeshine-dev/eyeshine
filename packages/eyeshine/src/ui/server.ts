// Local server of the review UI (`eyeshine ui`).
//
// Security model: the server binds to 127.0.0.1 only and checks the Host header (DNS rebinding). Access needs a
// random token, given once in the printed URL and exchanged for an HttpOnly, SameSite=Strict cookie. State-changing
// requests (POST, PUT) also need the `x-eyeshine: 1` header and, when the browser sends one, a same-origin Origin
// header. Files are served only from the run directories (PNG) and the UI assets, through the path sandbox; the region
// editor writes only `<regionsDir>/<checkId>.json` for checks of a known run (see regions-api.ts).
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { z } from "zod";
import type { VisionModel } from "../ai/types";
import { baseCheckId } from "../core/naming";
import { applyReviewActions } from "../core/review-actions";
import { runPaths } from "../core/run-store";
import type { ResolvedConfig } from "../core/schema/config";
import { INDEX_HTML, UI_CSS } from "./assets";
import { RegionsError, readRegions, writeRegions } from "./regions-api";
import { tryRegion } from "./regions-try-api";
import { listRuns, loadRun } from "./runs";
import { contentTypeOf, isRunId, resolveInside } from "./sandbox";
import type { DecisionResponse } from "./types";

export interface UiServerOptions {
  rootDir: string;
  config: ResolvedConfig;
  /** Absolute path of the browser app bundle (dist/ui/app.js). */
  appScript: string;
  /** 0 = any free port (default). */
  port?: number;
  /** Default reviewer name shown in the UI (git user.name or EYESHINE_REVIEWER). */
  reviewer?: string;
  /** Fixed token (tests); default 32 random bytes. */
  token?: string;
  /** Model for the prompt playground (tests); default: the configured AI provider. */
  aiModel?: VisionModel;
}

export interface UiServer {
  /** URL to open, with the one-time token. */
  url: string;
  port: number;
  token: string;
  close(): Promise<void>;
}

const COOKIE = "eyeshine_token";
const MAX_BODY = 64 * 1024;
/** Regions files hold up to 200 rules with prompts of up to 2000 characters. */
const MAX_REGIONS_BODY = 1024 * 1024;

export const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
  "cross-origin-resource-policy": "same-origin",
};

const DecisionRequestSchema = z.object({
  action: z.enum(["approve", "reject", "update"]),
  checkIds: z.array(z.string().min(1).max(500)).min(1).max(1000),
  by: z.string().trim().min(1).max(200),
  reason: z.string().max(2000).optional(),
});

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function sameToken(expected: string, given: string | undefined): boolean {
  if (given === undefined) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

function cookieOf(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return value.join("=");
  }
  return undefined;
}

function send(res: ServerResponse, status: number, body: string | Uint8Array, contentType: string): void {
  res.writeHead(status, { ...SECURITY_HEADERS, "content-type": contentType });
  res.end(body);
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  send(res, status, JSON.stringify(value), "application/json");
}

async function readBody(req: IncomingMessage, max = MAX_BODY): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) throw new HttpError(413, "Request body too large");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Starts the review UI server. */
export async function startUiServer(options: UiServerOptions): Promise<UiServer> {
  const token = options.token ?? randomBytes(32).toString("hex");
  const { rootDir, config } = options;
  const runsDir = runPaths(rootDir, config.outputDir).runs;
  let port = 0;
  /** A rule is being tried: tries are real model requests, one at a time. */
  let trying = false;

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const host = req.headers.host ?? "";
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`)
      throw new HttpError(421, "Unexpected Host header");
    const url = new URL(req.url ?? "/", `http://${host}`);
    const method = req.method ?? "GET";

    // One-time token in the URL → cookie, then a clean URL.
    if (method === "GET" && url.pathname === "/" && url.searchParams.has("token")) {
      if (!sameToken(token, url.searchParams.get("token") ?? undefined))
        throw new HttpError(403, "Invalid token");
      res.writeHead(303, {
        ...SECURITY_HEADERS,
        location: "/",
        "set-cookie": `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/`,
      });
      res.end();
      return;
    }
    if (!sameToken(token, cookieOf(req, COOKIE))) {
      throw new HttpError(401, "Open the URL printed by `eyeshine ui` (it contains the access token)");
    }

    if (method === "POST" || method === "PUT") {
      if (req.headers["x-eyeshine"] !== "1") throw new HttpError(403, "Missing x-eyeshine header");
      const origin = req.headers.origin;
      if (origin !== undefined && origin !== `http://${host}`)
        throw new HttpError(403, "Cross-origin request");
    }

    const regionsMatch = /^\/api\/runs\/([^/]+)\/checks\/([^/]+)\/regions(\/try)?$/.exec(url.pathname);
    const isTry = regionsMatch?.[3] !== undefined;
    if (regionsMatch && (isTry ? method === "POST" : method === "GET" || method === "PUT")) {
      let runId: string;
      let checkId: string;
      try {
        runId = decodeURIComponent(regionsMatch[1] ?? "");
        checkId = decodeURIComponent(regionsMatch[2] ?? "");
      } catch {
        throw new HttpError(400, "Bad path");
      }
      if (!isRunId(runId)) throw new HttpError(404, "Unknown run");
      const manifest = await loadRun(rootDir, config.outputDir, runId);
      if (!manifest) throw new HttpError(404, "Unknown run");
      const check = manifest.checks.find((c) => c.id === checkId);
      if (check === undefined) throw new HttpError(404, "Unknown check");
      // Every project of a check shares its regions file, like its rules in code.
      const regionsId = baseCheckId(check);
      if (isTry) {
        if (trying) throw new HttpError(429, "Another rule is being tried; wait for its answer.");
        trying = true;
        try {
          let body: unknown;
          try {
            body = JSON.parse(await readBody(req));
          } catch (error) {
            if (error instanceof HttpError) throw error;
            throw new HttpError(400, "Invalid try request");
          }
          const result = await tryRegion(
            {
              rootDir,
              config,
              runDir: join(runsDir, runId),
              check,
              ...(options.aiModel ? { model: options.aiModel } : {}),
            },
            body,
          );
          return sendJson(res, 200, result);
        } catch (error) {
          if (error instanceof RegionsError) throw new HttpError(error.status, error.message);
          throw error;
        } finally {
          trying = false;
        }
      }
      try {
        if (method === "GET")
          return sendJson(res, 200, await readRegions(rootDir, config.regionsDir, regionsId));
        let body: unknown;
        try {
          body = JSON.parse(await readBody(req, MAX_REGIONS_BODY));
        } catch (error) {
          if (error instanceof HttpError) throw error;
          throw new HttpError(400, "Invalid regions request");
        }
        return sendJson(res, 200, await writeRegions(rootDir, config.regionsDir, regionsId, body));
      } catch (error) {
        if (error instanceof RegionsError) throw new HttpError(error.status, error.message);
        throw error;
      }
    }

    if (method === "POST") {
      const match = /^\/api\/runs\/([^/]+)\/decisions$/.exec(url.pathname);
      if (!match) throw new HttpError(404, "Not found");
      const runId = decodeURIComponent(match[1] ?? "");
      if (!isRunId(runId)) throw new HttpError(404, "Unknown run");
      let parsed: z.infer<typeof DecisionRequestSchema>;
      try {
        parsed = DecisionRequestSchema.parse(JSON.parse(await readBody(req)));
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(400, "Invalid decision request");
      }
      const manifest = await loadRun(rootDir, config.outputDir, runId);
      if (!manifest) throw new HttpError(404, "Unknown run");
      try {
        const result = await applyReviewActions({
          rootDir,
          config,
          runDir: join(runsDir, runId),
          manifest,
          action: parsed.action,
          checkIds: parsed.checkIds,
          by: parsed.by,
          ...(parsed.reason !== undefined && parsed.reason.trim() !== "" ? { reason: parsed.reason } : {}),
        });
        sendJson(res, 200, result satisfies DecisionResponse);
      } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : String(error));
      }
      return;
    }
    if (method !== "GET") throw new HttpError(405, "Method not allowed");

    if (url.pathname === "/") return send(res, 200, INDEX_HTML, "text/html; charset=utf-8");
    if (url.pathname === "/assets/ui.css") return send(res, 200, UI_CSS, "text/css; charset=utf-8");
    if (url.pathname === "/assets/app.js") {
      return send(res, 200, await readFile(options.appScript), "text/javascript; charset=utf-8");
    }
    if (url.pathname === "/api/config") return sendJson(res, 200, { reviewer: options.reviewer ?? "" });
    if (url.pathname === "/api/runs") return sendJson(res, 200, await listRuns(rootDir, config.outputDir));

    const runMatch = /^\/api\/runs\/([^/]+)$/.exec(url.pathname);
    if (runMatch) {
      const manifest = await loadRun(rootDir, config.outputDir, decodeURIComponent(runMatch[1] ?? ""));
      if (!manifest) throw new HttpError(404, "Unknown run");
      return sendJson(res, 200, manifest);
    }

    const fileMatch = /^\/files\/runs\/([^/]+)\/(.+)$/.exec(url.pathname);
    if (fileMatch) {
      let runId: string;
      let relPath: string;
      try {
        runId = decodeURIComponent(fileMatch[1] ?? "");
        relPath = (fileMatch[2] ?? "").split("/").map(decodeURIComponent).join("/");
      } catch {
        throw new HttpError(400, "Bad path");
      }
      if (!isRunId(runId)) throw new HttpError(404, "Not found");
      const file = resolveInside(resolve(runsDir, runId), relPath);
      if (file === null || contentTypeOf(file) !== "image/png") throw new HttpError(404, "Not found");
      try {
        return send(res, 200, await readFile(file), "image/png");
      } catch {
        throw new HttpError(404, "Not found");
      }
    }
    throw new HttpError(404, "Not found");
  };

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      const status = error instanceof HttpError ? error.status : 500;
      const message = error instanceof HttpError ? error.message : "Internal error";
      if (!res.headersSent) sendJson(res, status, { error: message });
      else res.end();
    });
  });
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", () => resolveListen());
  });
  port = (server.address() as AddressInfo).port;

  return {
    url: `http://127.0.0.1:${port}/?token=${token}`,
    port,
    token,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.closeAllConnections();
        server.close(() => resolveClose());
      }),
  };
}
