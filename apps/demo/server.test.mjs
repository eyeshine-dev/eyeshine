import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDemoServer } from "./server.mjs";

let root;
let server;
let base;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "demo-site-"));
  await mkdir(join(root, "css"));
  await writeFile(
    join(root, "index.html"),
    '<!doctype html><html lang="en" data-variant=""><body>home</body></html>',
  );
  await writeFile(
    join(root, "menu.html"),
    '<!doctype html><html lang="en" data-variant=""><body>menu</body></html>',
  );
  await writeFile(join(root, "css/site.css"), "body{color:red}");
  await writeFile(join(root, "logo.svg"), "<svg/>");
  server = createDemoServer({ root, variant: "fab-shift" });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(root, { recursive: true, force: true });
});

describe("demo server", () => {
  it("serves index.html for / with the variant injected", async () => {
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/html/);
    expect(await res.text()).toContain('<html lang="en" data-variant="fab-shift">');
  });

  it("lets the query string override the variant", async () => {
    const text = await (await fetch(`${base}/menu.html?variant=price-change`)).text();
    expect(text).toContain('data-variant="price-change"');
  });

  it("sanitises variants", async () => {
    const text = await (await fetch(`${base}/menu.html?variant=%22%3E%3Cscript%3E`)).text();
    expect(text).toContain('data-variant="script"');
    expect(text).not.toContain("<script>");
  });

  it("serves static files with content types and no caching", async () => {
    const css = await fetch(`${base}/css/site.css`);
    expect(css.headers.get("content-type")).toMatch(/^text\/css/);
    expect(css.headers.get("cache-control")).toBe("no-store");
    expect(await css.text()).toBe("body{color:red}");
    expect((await fetch(`${base}/logo.svg`)).headers.get("content-type")).toMatch(/^image\/svg\+xml/);
  });

  it("returns 404 for missing files and blocks path traversal", async () => {
    expect((await fetch(`${base}/nope.html`)).status).toBe(404);
    expect((await fetch(`${base}/..%2f..%2fetc%2fpasswd`)).status).toBe(404);
    expect((await fetch(`${base}/css/../../secret`)).status).toBe(404);
  });

  it("identifies the active variant for Playwright server reuse", async () => {
    const matching = await fetch(`${base}/__variant/fab-shift`);
    expect(matching.status).toBe(200);
    expect(await matching.text()).toBe("ok");
    expect((await fetch(`${base}/__variant/none`)).status).toBe(404);
    expect((await fetch(`${base}/__variant/price-change`)).status).toBe(404);
  });
});
