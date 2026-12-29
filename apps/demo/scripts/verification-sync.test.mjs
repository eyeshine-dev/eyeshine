// VERIFICATION.md must match docs/feature-matrix.md: run `pnpm verification` after editing the matrix.
import { describe, expect, it, vi } from "vitest";
import { main } from "./verification.mjs";

describe("VERIFICATION.md", () => {
  it("is up to date with the feature matrix", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await main(["--check"])).toBe(0);
    vi.restoreAllMocks();
  });
});
