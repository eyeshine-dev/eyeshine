import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkMachinePaths, checkPackFiles, checkVersions, main } from "./release-check.mjs";

const CHANGELOG =
  "# Changelog\n\nIntro.\n\n## 1.0.0-rc.0 — 2026-12-14\n\n- First release candidate.\n\n## 0.9.0 — 2026-11-01\n";

describe("checkVersions", () => {
  it("accepts a consistent version", () => {
    expect(
      checkVersions({
        pkgVersion: "1.0.0-rc.0",
        versionTs: 'export const VERSION = "1.0.0-rc.0";\n',
        changelog: CHANGELOG,
      }),
    ).toEqual([]);
  });

  it("names every inconsistency", () => {
    expect(
      checkVersions({
        pkgVersion: "1.0",
        versionTs: 'export const VERSION = "0.0.0";',
        changelog: "# Changelog\n\n## 1.0 - 2026-12-14\n",
      }),
    ).toEqual([
      "package.json version 1.0 is not semver",
      'src/version.ts does not export VERSION = "1.0"',
      'CHANGELOG.md must start with a "## 1.0 — <date>" entry',
    ]);
    expect(
      checkVersions({
        pkgVersion: "1.0.1",
        versionTs: 'export const VERSION = "1.0.1";',
        changelog: CHANGELOG,
      }),
    ).toEqual(['CHANGELOG.md must start with a "## 1.0.1 — <date>" entry']);
    expect(
      checkVersions({
        pkgVersion: "1.0.0-rc.0",
        versionTs: 'export const VERSION = "1.0.0-rc.0";',
        changelog: "## 1.0.0-rc.0 — soon\n",
      }),
    ).toEqual(['CHANGELOG.md must start with a "## 1.0.0-rc.0 — <date>" entry']);
  });
});

describe("checkPackFiles", () => {
  it("requires the docs and dist, and refuses sources and tests", () => {
    expect(checkPackFiles(["README.md", "LICENSE", "package.json", "dist/index.mjs"])).toEqual([]);
    expect(checkPackFiles(["package.json", "src/index.ts", "dist/x.test.mjs"])).toEqual([
      "missing README.md",
      "missing LICENSE",
      "missing dist/",
      "unexpected file src/index.ts",
      "unexpected file dist/x.test.mjs",
    ]);
  });
});

describe("checkMachinePaths", () => {
  it("finds paths of a developer machine or CI runner", () => {
    expect(
      checkMachinePaths([
        { path: "dist/a.mjs", text: 'const x = "../src/a.ts"; // fine' },
        { path: "dist/b.mjs.map", text: '{"sources":["/home/runner/work/x.ts","/home/other"]}' },
        { path: "dist/c.mjs", text: "at /root/workspace/x" },
        { path: "dist/d.mjs", text: "C:\\Users\\raul\\x" },
        { path: "dist/e.mjs", text: "open /Users/raul/Desktop" },
      ]),
    ).toEqual([
      "machine path in dist/b.mjs.map: /home/runner",
      "machine path in dist/c.mjs: /root/",
      "machine path in dist/d.mjs: C:\\Users\\",
      "machine path in dist/e.mjs: /Users/raul",
    ]);
  });
});

describe("main", () => {
  afterEach(() => vi.restoreAllMocks());
  const root = "/repo";
  const files = {
    [join(root, "packages/eyeshine/package.json")]: JSON.stringify({ version: "1.0.0-rc.0" }),
    [join(root, "packages/eyeshine/src/version.ts")]: 'export const VERSION = "1.0.0-rc.0";\n',
    [join(root, "CHANGELOG.md")]: CHANGELOG,
    [join(root, "packages/eyeshine/dist/index.mjs")]: "export {};",
    [join(root, "packages/eyeshine/package.json")]: JSON.stringify({ version: "1.0.0-rc.0" }),
    [join(root, "packages/eyeshine/README.md")]: "# eyeshine",
  };
  const pack = (paths) => JSON.stringify([{ files: paths.map((path) => ({ path })) }]);

  it("passes a complete release", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const calls = [];
    const run = (cmd, args, cwd) => {
      calls.push([cmd, args, cwd]);
      return pack(["README.md", "LICENSE", "package.json", "dist/index.mjs"]);
    };
    expect(main({ root, run, read: (p) => files[p] ?? "" })).toBe(0);
    expect(calls).toEqual([["npm", ["pack", "--dry-run", "--json"], join(root, "packages/eyeshine")]]);
    expect(log).toHaveBeenCalledWith("✓ release check passed (1.0.0-rc.0, 4 files)");
  });

  it("reads the output of npm 12, an object keyed by package name", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const [entry] = JSON.parse(pack(["README.md", "LICENSE", "package.json", "dist/index.mjs"]));
    const run = () => JSON.stringify({ eyeshine: entry });
    expect(main({ root, run, read: (p) => files[p] ?? "" })).toBe(0);
    expect(log).toHaveBeenCalledWith("✓ release check passed (1.0.0-rc.0, 4 files)");
  });

  it("reports every problem", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const run = () => pack(["package.json", "dist/index.mjs"]);
    const read = (p) =>
      p.replaceAll("\\", "/").endsWith("dist/index.mjs") ? "at /root/x" : (files[p] ?? "");
    expect(main({ root, run, read })).toBe(1);
    expect(err.mock.calls.map((c) => c[0])).toEqual([
      "✗ missing README.md",
      "✗ missing LICENSE",
      "✗ machine path in dist/index.mjs: /root/",
    ]);
  });
});
