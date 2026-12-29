// Whisker Café — tiny static file server for the demo site.
// Node built-ins only. Used directly (`node server.mjs`) and by the e2e tests
// through `createDemoServer`.

import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".png": "image/png",
  ".json": "application/json",
};

const NOT_FOUND_BODY = "Not found";
const NOT_FOUND_TYPE = "text/plain; charset=utf-8";

function contentTypeFor(filePath) {
  return CONTENT_TYPES[path.extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

/** Lowercases a variant and keeps only [a-z0-9-] characters. */
function sanitiseVariant(value) {
  return value.toLowerCase().replace(/[^a-z0-9-]/g, "");
}

function send(res, status, body, contentType) {
  res.writeHead(status, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function sendNotFound(res) {
  send(res, 404, NOT_FOUND_BODY, NOT_FOUND_TYPE);
}

/**
 * Creates (but does not start) the demo site HTTP server.
 *
 * Serves files from `root`; "/" maps to index.html. Path traversal is blocked
 * and missing files answer 404 ("Not found"). For .html responses the first
 * `data-variant=""` is replaced with the active variant: the `variant` query
 * parameter when present, otherwise the server's `variant` option.
 */
export function createDemoServer({ root, variant = "" }) {
  const resolvedRoot = path.resolve(root);
  const activeVariant = sanitiseVariant(variant) || "none";

  return createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url ?? "/", "http://127.0.0.1");
    } catch {
      sendNotFound(res);
      return;
    }

    let decodedPath;
    try {
      decodedPath = decodeURIComponent(url.pathname);
    } catch {
      sendNotFound(res);
      return;
    }

    // Playwright uses this endpoint to reuse a server only when its variant matches.
    if (decodedPath.startsWith("/__variant/")) {
      if (decodedPath === `/__variant/${activeVariant}`) {
        send(res, 200, "ok", NOT_FOUND_TYPE);
      } else {
        sendNotFound(res);
      }
      return;
    }

    const target = decodedPath === "/" ? "/index.html" : decodedPath;
    const filePath = path.resolve(resolvedRoot, `.${target}`);
    if (filePath !== resolvedRoot && !filePath.startsWith(resolvedRoot + path.sep)) {
      sendNotFound(res);
      return;
    }

    let fileStat;
    try {
      fileStat = await stat(filePath);
    } catch {
      fileStat = null;
    }
    if (fileStat === null || !fileStat.isFile()) {
      sendNotFound(res);
      return;
    }

    const contentType = contentTypeFor(filePath);
    let body;
    try {
      if (path.extname(filePath).toLowerCase() === ".html") {
        const queryVariant = url.searchParams.get("variant");
        const active = sanitiseVariant(queryVariant ?? variant);
        const html = await readFile(filePath, "utf8");
        body = html.replace('data-variant=""', `data-variant="${active}"`);
      } else {
        body = await readFile(filePath);
      }
    } catch {
      sendNotFound(res);
      return;
    }
    send(res, 200, body, contentType);
  });
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const siteRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "site");
  const port = Number(process.env.PORT) || 4173;
  const demoVariant = process.env.DEMO_VARIANT ?? "";
  const server = createDemoServer({ root: siteRoot, variant: demoVariant });
  server.listen(port, "127.0.0.1", () => {
    // biome-ignore lint/suspicious/noConsole: command-line entry point announces its URL
    console.log(`Whisker Café on http://127.0.0.1:${port} (variant: ${demoVariant || "none"})`);
  });
}
