import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findOutputDir, prepareFrom } from "./from";

let base: string;
let temp: string;
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "eyeshine-from-src-"));
  temp = await mkdtemp(join(tmpdir(), "eyeshine-from-tmp-"));
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
  await rm(temp, { recursive: true, force: true });
});

const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const zipFile = async (name: string) => {
  await writeFile(join(base, name), Buffer.concat([ZIP_MAGIC, Buffer.from("rest")]));
  return name;
};
const entries = (list: Array<[string, string]>) => () =>
  list.map(([name, text]) => ({ name, data: new TextEncoder().encode(text) }));

describe("findOutputDir", () => {
  it("finds runs/ at the root, in .eyeshine or one folder down", async () => {
    expect(await findOutputDir(base)).toBeNull();
    await mkdir(join(base, "b-artifact/.eyeshine/runs"), { recursive: true });
    expect(await findOutputDir(base)).toBe(join(base, "b-artifact/.eyeshine"));
    await mkdir(join(base, "a-artifact/runs"), { recursive: true });
    expect(await findOutputDir(base)).toBe(join(base, "a-artifact"));
    await mkdir(join(base, ".eyeshine/runs"), { recursive: true });
    expect(await findOutputDir(base)).toBe(join(base, ".eyeshine"));
    await mkdir(join(base, "runs"), { recursive: true });
    expect(await findOutputDir(base)).toBe(base);
  });
});

describe("prepareFrom", () => {
  it("uses a directory in place", async () => {
    await mkdir(join(base, "artifact/runs/r1"), { recursive: true });
    const source = await prepareFrom("artifact", base, { tempRoot: temp, unzip: () => [] });
    expect(source).toMatchObject({ outputDir: join(base, "artifact"), kind: "directory" });
    await source.cleanup();
    expect(existsSync(join(base, "artifact/runs/r1"))).toBe(true);
  });

  it("extracts a ZIP into a temporary directory and cleans up", async () => {
    const name = await zipFile("report.zip");
    const unzip = entries([
      [".eyeshine/runs/r1/manifest.json", "{}"],
      [".eyeshine/runs/r1/home/actual.png", "png"],
    ]);
    const source = await prepareFrom(name, base, { tempRoot: temp, unzip });
    expect(source.kind).toBe("zip");
    expect(source.outputDir.startsWith(join(temp, "eyeshine-from-"))).toBe(true);
    expect(source.outputDir.endsWith(".eyeshine")).toBe(true);
    expect(await readFile(join(source.outputDir, "runs/r1/home/actual.png"), "utf8")).toBe("png");
    await source.cleanup();
    expect(await readdir(temp)).toEqual([]);
  });

  it("explains what is wrong and leaves nothing behind", async () => {
    const options = { tempRoot: temp, unzip: entries([["notes.txt", "x"]]) };
    await expect(prepareFrom("missing.zip", base, options)).rejects.toThrow(
      "--from: missing.zip does not exist",
    );
    await writeFile(join(base, "notes.txt"), "hello");
    await expect(prepareFrom("notes.txt", base, options)).rejects.toThrow(
      "--from: notes.txt is not a directory or a ZIP archive",
    );
    await mkdir(join(base, "empty"));
    await expect(prepareFrom("empty", base, options)).rejects.toThrow(
      "--from: no eyeshine runs in empty (expected a runs/ directory)",
    );
    const name = await zipFile("other.zip");
    await expect(prepareFrom(name, base, options)).rejects.toThrow("--from: no eyeshine runs in other.zip");
    await expect(prepareFrom(name, base, { ...options, maxArchiveBytes: 4 })).rejects.toThrow(
      "--from: other.zip is larger than 4 bytes",
    );
    const broken = () => {
      throw new Error("Corrupt data: x");
    };
    await expect(prepareFrom(name, base, { tempRoot: temp, unzip: broken })).rejects.toThrow(
      "Corrupt data: x",
    );
    await expect(
      prepareFrom(name, base, { tempRoot: temp, unzip: entries([["../escape.txt", "x"]]) }),
    ).rejects.toThrow("--from: unsafe entry ../escape.txt");
    expect(await readdir(temp)).toEqual([]);
    expect(existsSync(join(temp, "..", "escape.txt"))).toBe(false);
  });
});
