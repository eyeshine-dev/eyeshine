import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { baselineRelativePath, findBaseline, listBaselines, writeBaseline } from "./baselines";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "eyeshine-baselines-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function put(rel: string, content = "png"): Promise<void> {
  const file = join(root, rel);
  await mkdir(join(file, ".."), { recursive: true });
  await writeFile(file, content);
}

describe("baselineRelativePath", () => {
  it("builds <dir>/<fingerprint>/<checkId>.png", () => {
    expect(baselineRelativePath("eyeshine/baselines", "chromium-1280x720@1x-linux", "home")).toBe(
      "eyeshine/baselines/chromium-1280x720@1x-linux/home.png",
    );
  });

  it("normalises the directory", () => {
    expect(baselineRelativePath("./shots/", "fp", "a")).toBe("shots/fp/a.png");
    expect(baselineRelativePath("shots\\win", "fp", "a")).toBe("shots/win/fp/a.png");
  });

  it.each([
    ["", "a"],
    ["fp", ""],
    ["f/p", "a"],
    ["fp", "a\\b"],
    ["..", "a"],
    ["fp", "."],
  ])("rejects fingerprint %j / checkId %j", (fp, id) => {
    expect(() => baselineRelativePath("b", fp, id)).toThrow(TypeError);
  });
});

describe("findBaseline", () => {
  it("returns null when nothing exists", async () => {
    expect(await findBaseline(root, "b", "fp1", "home", "any-fingerprint")).toBeNull();
  });

  it("finds the exact baseline", async () => {
    await put("b/fp1/home.png");
    expect(await findBaseline(root, "b", "fp1", "home", "off")).toEqual({
      path: join(root, "b/fp1/home.png"),
      relativePath: "b/fp1/home.png",
      fingerprint: "fp1",
      source: "exact",
    });
  });

  it("does not fall back unless asked", async () => {
    await put("b/fp2/home.png");
    expect(await findBaseline(root, "b", "fp1", "home", "off")).toBeNull();
  });

  it("falls back to the first other fingerprint in alphabetical order", async () => {
    await put("b/zeta/home.png");
    await put("b/alpha/home.png");
    await put("b/beta/other.png");
    expect(await findBaseline(root, "b", "fp1", "home", "any-fingerprint")).toEqual({
      path: join(root, "b/alpha/home.png"),
      relativePath: "b/alpha/home.png",
      fingerprint: "alpha",
      source: "fallback",
    });
  });

  it("prefers the exact baseline over fallbacks", async () => {
    await put("b/alpha/home.png");
    await put("b/fp1/home.png");
    expect((await findBaseline(root, "b", "fp1", "home", "any-fingerprint"))?.source).toBe("exact");
  });

  it("accepts an absolute baselines directory", async () => {
    const abs = join(root, "abs");
    await put("abs/fp/home.png");
    const found = await findBaseline("/somewhere/else", abs, "fp", "home", "off");
    expect(found?.path).toBe(join(abs, "fp/home.png"));
  });
});

describe("writeBaseline", () => {
  it("writes the bytes and creates directories", async () => {
    const loc = await writeBaseline(
      root,
      "eyeshine/baselines",
      "fp",
      "cart--total",
      new Uint8Array([1, 2, 3]),
    );
    expect(loc).toEqual({
      path: join(root, "eyeshine/baselines/fp/cart--total.png"),
      relativePath: "eyeshine/baselines/fp/cart--total.png",
      fingerprint: "fp",
      source: "exact",
    });
    expect(Array.from(await readFile(loc.path))).toEqual([1, 2, 3]);
  });

  it("overwrites an existing baseline and leaves no temporary files", async () => {
    await writeBaseline(root, "b", "fp", "home", new Uint8Array([1]));
    await writeBaseline(root, "b", "fp", "home", new Uint8Array([9, 9]));
    expect(Array.from(await readFile(join(root, "b/fp/home.png")))).toEqual([9, 9]);
    expect(await readdir(join(root, "b/fp"))).toEqual(["home.png"]);
  });
});

describe("listBaselines", () => {
  it("returns [] when the directory does not exist", async () => {
    expect(await listBaselines(root, "missing")).toEqual([]);
  });

  it("lists png baselines sorted by fingerprint and check id", async () => {
    await put("b/fp2/b.png");
    await put("b/fp1/z.png");
    await put("b/fp1/a.png");
    await put("b/fp1/notes.txt");
    await put("b/stray.png");
    expect(await listBaselines(root, "b")).toEqual([
      { fingerprint: "fp1", checkId: "a", relativePath: "b/fp1/a.png" },
      { fingerprint: "fp1", checkId: "z", relativePath: "b/fp1/z.png" },
      { fingerprint: "fp2", checkId: "b", relativePath: "b/fp2/b.png" },
    ]);
  });
});
