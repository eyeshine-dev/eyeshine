import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { contentTypeOf, isRunId, resolveInside } from "./sandbox";

const root = resolve("/srv/project/.eyeshine");

describe("resolveInside", () => {
  it("resolves safe relative paths", () => {
    expect(resolveInside(root, "runs/r1/manifest.json")).toBe(join(root, "runs", "r1", "manifest.json"));
    expect(resolveInside(root, "a.png")).toBe(join(root, "a.png"));
    expect(resolveInside(root, "runs/r1/checks/home--page/actual.png")).toBe(
      join(root, "runs", "r1", "checks", "home--page", "actual.png"),
    );
    expect(resolveInside(root, "%2e%2e/x")).toBe(join(root, "%2e%2e", "x"));
  });

  it.each([
    [""],
    [".."],
    ["../secret"],
    ["runs/../../etc/passwd"],
    ["runs/./r1"],
    ["runs/../runs/r1"],
    ["/etc/passwd"],
    ["C:/Windows/win.ini"],
    ["c:relative"],
    ["runs\\..\\..\\x"],
    ["a\u0000.png"],
    ["runs//r1"],
    ["runs/r1/"],
    [".git/config"],
    ["runs/.hidden/x.png"],
    ["."],
  ])("rejects %j", (bad) => {
    expect(resolveInside(root, bad)).toBeNull();
  });
});

describe("contentTypeOf", () => {
  it("maps known extensions and refuses the rest", () => {
    expect(contentTypeOf("a/b.png")).toBe("image/png");
    expect(contentTypeOf("A.PNG")).toBe("image/png");
    expect(contentTypeOf("m.json")).toBe("application/json");
    expect(contentTypeOf("index.html")).toBe("text/html; charset=utf-8");
    expect(contentTypeOf("app.mjs")).toBe("text/javascript; charset=utf-8");
    expect(contentTypeOf("app.js")).toBe("text/javascript; charset=utf-8");
    expect(contentTypeOf("s.css")).toBe("text/css; charset=utf-8");
    expect(contentTypeOf("i.svg")).toBe("image/svg+xml");
    expect(contentTypeOf("app.mjs.map")).toBe("application/json");
    expect(contentTypeOf("x.ts")).toBeNull();
    expect(contentTypeOf("noext")).toBeNull();
    expect(contentTypeOf(".env")).toBeNull();
  });
});

describe("isRunId", () => {
  it("accepts run directory names only", () => {
    expect(isRunId("20261214-130831-729c")).toBe(true);
    expect(isRunId("my_run.2")).toBe(true);
    expect(isRunId("a".repeat(100))).toBe(true);
    for (const bad of ["", ".", "..", ".hidden", "a/b", "a\\b", "a b", "a".repeat(101), "run%2F1", "ü"]) {
      expect(isRunId(bad)).toBe(false);
    }
  });
});
