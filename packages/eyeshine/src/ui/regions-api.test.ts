import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isSafeCheckId, MAX_REGIONS, RegionsError, readRegions, writeRegions } from "./regions-api";

const rect = { x: 1, y: 2, width: 30, height: 40 };
let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "eyeshine-regions-api-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("isSafeCheckId", () => {
  it("accepts check ids and refuses anything that could escape or misname a file", () => {
    expect(isSafeCheckId("home--whole-page")).toBe(true);
    expect(isSafeCheckId("menu.v2_x-1")).toBe(true);
    for (const id of [
      "",
      "../x",
      "a/b",
      "a\\b",
      ".git",
      "a..b",
      "con",
      "COM1",
      "x".repeat(201),
      "a b",
      "é",
      "a\u0000",
    ]) {
      expect(isSafeCheckId(id), id).toBe(false);
    }
  });
});

describe("readRegions / writeRegions", () => {
  it("returns an empty list for a check without a file", async () => {
    expect(await readRegions(root, "eyeshine/regions", "home")).toEqual({
      path: "eyeshine/regions/home.json",
      exists: false,
      regions: [],
    });
  });

  it("writes, reads back and deletes with an empty list", async () => {
    const regions = [
      { type: "ai", name: "clock", rect, prompt: "Any time" },
      { type: "displacement", rect, maxShift: 8 },
    ];
    const written = await writeRegions(root, "eyeshine/regions", "home", { regions });
    expect(written).toEqual({
      path: "eyeshine/regions/home.json",
      exists: true,
      regions: [regions[0], { ...regions[1], maxDiffRatio: 0 }],
    });
    const file = JSON.parse(await readFile(join(root, "eyeshine/regions/home.json"), "utf8"));
    expect(file).toMatchObject({ version: 1, checkId: "home", regions: written.regions });
    expect(await readRegions(root, "eyeshine/regions", "home")).toEqual(written);

    expect(await writeRegions(root, "eyeshine/regions", "home", { regions: [] })).toEqual({
      path: "eyeshine/regions/home.json",
      exists: false,
      regions: [],
    });
    await expect(readFile(join(root, "eyeshine/regions/home.json"))).rejects.toThrow();
    expect((await writeRegions(root, "eyeshine/regions", "home", { regions: [] })).exists).toBe(false);
  });

  it("refuses unsafe check ids before touching the disk", async () => {
    for (const id of ["../../evil", ".hidden", "con"]) {
      await expect(writeRegions(root, "eyeshine/regions", id, { regions: [] })).rejects.toMatchObject({
        status: 400,
        message: "This check id cannot name a regions file",
      });
      await expect(readRegions(root, "eyeshine/regions", id)).rejects.toBeInstanceOf(RegionsError);
    }
  });

  it("validates the body with the runners' schema", async () => {
    const bad = [
      [{ regions: [{ type: "ai", rect, prompt: "" }] }, "Invalid regions (regions.0.prompt)"],
      [
        { regions: [{ type: "ignore" }] },
        "Invalid regions (regions.0.selector): A region needs exactly one target",
      ],
      [{ regions: [{ type: "ignore", rect }], extra: 1 }, "Invalid regions"],
      [
        { regions: Array.from({ length: MAX_REGIONS + 1 }, () => ({ type: "ignore", rect })) },
        "Invalid regions (regions)",
      ],
      [null, "Invalid regions"],
    ] as const;
    for (const [body, message] of bad) {
      await expect(writeRegions(root, "eyeshine/regions", "home", body)).rejects.toMatchObject({
        status: 400,
      });
      await expect(writeRegions(root, "eyeshine/regions", "home", body)).rejects.toThrow(message);
    }
    await expect(readFile(join(root, "eyeshine/regions/home.json"))).rejects.toThrow();
  });

  it("reports a broken file with its repo-relative path", async () => {
    await mkdir(join(root, "eyeshine/regions"), { recursive: true });
    await writeFile(join(root, "eyeshine/regions/home.json"), "{ nope");
    const error = await readRegions(root, "eyeshine/regions", "home").catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 422 });
    expect((error as Error).message).toMatch(/^eyeshine\/regions\/home\.json cannot be edited: /);
    expect((error as Error).message).not.toContain(root);
  });
});
