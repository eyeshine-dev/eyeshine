import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { main, regressionRunProblem } from "./run-regressions.mjs";

const root = "/repo";
const check = { id: "menu--page", status: "passed", message: "" };
const manifest = (id, checks = [check]) => ({ run: { id }, checks });

const regressions = {
  default: "passed",
  variants: {
    "fab-shift": { expect: {} },
  },
};

function filesystem(files) {
  return {
    read: (path) => files[path],
    exists: (path) => Object.hasOwn(files, path),
  };
}

function writeManifest(files, id, checks) {
  files[join(root, ".eyeshine/latest.json")] = JSON.stringify({
    runId: id,
    manifest: `runs/${id}/manifest.json`,
  });
  files[join(root, ".eyeshine/runs", id, "manifest.json")] = JSON.stringify(manifest(id, checks));
}

afterEach(() => vi.restoreAllMocks());

describe("regressionRunProblem", () => {
  it("accepts a fresh non-empty manifest, including expected visual failures", () => {
    expect(
      regressionRunProblem({
        variant: "fab-shift",
        run: { status: 1 },
        previousRunId: "run-1",
        manifest: manifest("run-2"),
      }),
    ).toBeNull();
  });

  it("rejects missing, stale and empty runs", () => {
    const input = { variant: "fab-shift", run: { status: 0 }, previousRunId: "run-1" };
    expect(regressionRunProblem({ ...input, manifest: null })).toBe(
      "fab-shift: no run manifest was produced",
    );
    expect(regressionRunProblem({ ...input, manifest: manifest("run-1") })).toBe(
      "fab-shift: no new run was recorded",
    );
    expect(regressionRunProblem({ ...input, manifest: manifest("run-2", []) })).toBe(
      "fab-shift: the run has no checks",
    );
  });

  it("reports process spawning errors", () => {
    expect(
      regressionRunProblem({
        variant: "fab-shift",
        run: { error: new Error("pnpm not found") },
        previousRunId: null,
        manifest: null,
      }),
    ).toBe("fab-shift: pnpm not found");
  });
});

describe("main", () => {
  it("ignores a latest pointer to a deleted manifest", () => {
    const files = {
      [join(root, "regressions.json")]: JSON.stringify(regressions),
      [join(root, ".eyeshine/latest.json")]: JSON.stringify({
        runId: "deleted",
        manifest: "runs/deleted/manifest.json",
      }),
    };
    const spawn = () => {
      writeManifest(files, "fresh", [check]);
      return { status: 0, stdout: "", stderr: "" };
    };
    vi.spyOn(console, "log").mockImplementation(() => {});

    expect(main(["fab-shift"], root, { ...filesystem(files), spawn })).toBe(0);
  });

  it("fails instead of printing a successful 0/0 summary for an empty run", () => {
    const files = { [join(root, "regressions.json")]: JSON.stringify(regressions) };
    const spawn = () => {
      writeManifest(files, "empty", []);
      return { status: 0, stdout: "", stderr: "" };
    };
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(main(["fab-shift"], root, { ...filesystem(files), spawn })).toBe(1);
    expect(error).toHaveBeenCalledWith("✗ fab-shift: the run has no checks");
    expect(log).not.toHaveBeenCalled();
  });

  it("does not reject a fresh manifest just because expected visual checks fail", () => {
    const files = {
      [join(root, "regressions.json")]: JSON.stringify({
        ...regressions,
        variants: { "fab-shift": { expect: { "menu--page": "ai-rejected" } } },
      }),
    };
    const spawn = () => {
      writeManifest(files, "run-1", [{ ...check, status: "ai-rejected" }]);
      return { status: 1, stdout: "", stderr: "" };
    };
    vi.spyOn(console, "log").mockImplementation(() => {});

    expect(main(["fab-shift"], root, { ...filesystem(files), spawn })).toBe(0);
  });
});
