import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findConfigFile, findConfigFileSync, loadConfig, loadConfigSync, mergeConfig } from "./config-loader";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "eyeshine-config-"));
  await mkdir(join(root, ".git"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function put(rel: string, content: string): Promise<string> {
  const file = join(root, rel);
  await mkdir(join(file, ".."), { recursive: true });
  await writeFile(file, content);
  return file;
}

describe("findConfigFile", () => {
  it("returns null when there is no config", async () => {
    expect(await findConfigFile(root)).toBeNull();
  });

  it("finds a config in the directory", async () => {
    const file = await put("eyeshine.config.json", "{}");
    expect(await findConfigFile(root)).toBe(file);
  });

  it("prefers names in CONFIG_FILE_NAMES order", async () => {
    await put("eyeshine.config.json", "{}");
    const ts = await put("eyeshine.config.ts", "export default {};");
    expect(await findConfigFile(root)).toBe(ts);
  });

  it("searches parent directories up to the repository root", async () => {
    const file = await put("eyeshine.config.mjs", "export default {};");
    await mkdir(join(root, "apps/web/e2e"), { recursive: true });
    expect(await findConfigFile(join(root, "apps/web/e2e"))).toBe(file);
  });

  it("does not search above the repository root", async () => {
    await put("eyeshine.config.json", "{}");
    await mkdir(join(root, "nested/repo/.git"), { recursive: true });
    await mkdir(join(root, "nested/repo/src"), { recursive: true });
    expect(await findConfigFile(join(root, "nested/repo/src"))).toBeNull();
  });

  it("resolves an explicit file against cwd", async () => {
    const file = await put("configs/visual.json", "{}");
    expect(await findConfigFile(root, "configs/visual.json")).toBe(file);
    await expect(findConfigFile(root, "missing.json")).rejects.toThrow(/missing\.json/);
  });
});

describe("mergeConfig", () => {
  it("merges nested objects and replaces arrays", () => {
    const base = {
      baselinesDir: "a",
      comparison: { threshold: 0.2, includeAA: true },
      stabilize: { hide: [".x"] },
    };
    const merged = mergeConfig(base, { comparison: { threshold: 0.05 }, stabilize: { hide: [".y"] } });
    expect(merged).toEqual({
      baselinesDir: "a",
      comparison: { threshold: 0.05, includeAA: true },
      stabilize: { hide: [".y"] },
    });
    expect(base.comparison.threshold).toBe(0.2);
  });

  it("ignores undefined overrides", () => {
    expect(mergeConfig({ baselinesDir: "a" }, { baselinesDir: undefined })).toEqual({ baselinesDir: "a" });
  });
});

describe("loadConfig", () => {
  it("returns defaults without a config file", async () => {
    const loaded = await loadConfig({ cwd: root });
    expect(loaded.file).toBeNull();
    expect(loaded.rootDir).toBe(root);
    expect(loaded.config.baselinesDir).toBe("eyeshine/baselines");
  });

  it("loads JSON", async () => {
    const file = await put(
      "eyeshine.config.json",
      JSON.stringify({ baselinesDir: "shots", comparison: { threshold: 0.3 } }),
    );
    const loaded = await loadConfig({ cwd: root });
    expect(loaded.file).toBe(file);
    expect(loaded.config.baselinesDir).toBe("shots");
    expect(loaded.config.comparison).toMatchObject({ threshold: 0.3, maxDiffRatio: 0 });
  });

  it("loads TypeScript with a default export", async () => {
    await put(
      "eyeshine.config.ts",
      `const config: { outputDir: string; fallback: "any-fingerprint" } = { outputDir: "out", fallback: "any-fingerprint" };\nexport default config;\n`,
    );
    const loaded = await loadConfig({ cwd: root });
    expect(loaded.config.outputDir).toBe("out");
    expect(loaded.config.fallback).toBe("any-fingerprint");
  });

  it("loads ES modules", async () => {
    await put("eyeshine.config.mjs", `export default { regionsDir: "regions" };\n`);
    expect((await loadConfig({ cwd: root })).config.regionsDir).toBe("regions");
  });

  it("uses the config file directory as root dir", async () => {
    await put("eyeshine.config.json", "{}");
    await mkdir(join(root, "e2e"));
    expect((await loadConfig({ cwd: join(root, "e2e") })).rootDir).toBe(root);
  });

  it("applies overrides on top of the file", async () => {
    await put("eyeshine.config.json", JSON.stringify({ comparison: { threshold: 0.3, includeAA: true } }));
    const loaded = await loadConfig({ cwd: root, overrides: { comparison: { threshold: 0.01 } } });
    expect(loaded.config.comparison).toMatchObject({ threshold: 0.01, includeAA: true });
  });

  it("explains validation errors with the file name", async () => {
    await put("eyeshine.config.json", JSON.stringify({ comparison: { threshold: 3 } }));
    await expect(loadConfig({ cwd: root })).rejects.toThrow(
      /^Invalid eyeshine config in .*eyeshine\.config\.json:.*threshold/s,
    );
  });

  it("loads an explicit config file", async () => {
    await put("custom/visual.mjs", `export default { baselinesDir: "custom-shots" };\n`);
    const loaded = await loadConfig({ cwd: root, configFile: "custom/visual.mjs" });
    expect(loaded.config.baselinesDir).toBe("custom-shots");
    expect(loaded.rootDir).toBe(join(root, "custom"));
  });
});

describe("loadConfigSync", () => {
  it("matches loadConfig for JSON, TypeScript and explicit files", async () => {
    await put("eyeshine.config.ts", `export default { outputDir: "out-ts" };\n`);
    expect(loadConfigSync({ cwd: root }).config.outputDir).toBe("out-ts");
    expect(loadConfigSync({ cwd: root })).toEqual(await loadConfig({ cwd: root }));
    await put("other/c.json", JSON.stringify({ outputDir: "out-json" }));
    expect(loadConfigSync({ cwd: root, configFile: "other/c.json" }).config.outputDir).toBe("out-json");
    expect(findConfigFileSync(root)).toBe(await findConfigFile(root));
  });

  it("returns defaults and reports invalid files", async () => {
    expect(loadConfigSync({ cwd: root }).file).toBeNull();
    await put("eyeshine.config.json", JSON.stringify({ fallback: "nope" }));
    expect(() => loadConfigSync({ cwd: root })).toThrow(/^Invalid eyeshine config in .*fallback/s);
  });
});
