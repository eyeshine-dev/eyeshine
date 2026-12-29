import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main, parseFeatureMatrix, renderVerification } from "./verification.mjs";

const MATRIX = [
  "# Feature matrix",
  "",
  "Intro text | with a pipe.",
  "",
  "| Feature | Demo scenario | Playwright | Cypress | Manual check |",
  "| :------ | ------------- | ---------- | ------- | ------------ |",
  "| Page capture | Menu page | `menu.spec.ts` › menu page | same `*.cy.ts` | `pnpm e2e`, check passes |",
  "| Escaped \\| pipe | — | unit tests | — | — |",
  "",
  "| Other | table |",
  "| --- | --- |",
  "| x | y |",
].join("\r\n");

describe("parseFeatureMatrix", () => {
  it("reads the rows of the feature table", () => {
    expect(parseFeatureMatrix(MATRIX)).toEqual([
      {
        feature: "Page capture",
        scenario: "Menu page",
        playwright: "`menu.spec.ts` › menu page",
        cypress: "same `*.cy.ts`",
        manual: "`pnpm e2e`, check passes",
      },
      { feature: "Escaped | pipe", scenario: "—", playwright: "unit tests", cypress: "—", manual: "—" },
    ]);
  });

  it("rejects malformed tables", () => {
    expect(() => parseFeatureMatrix("# nothing")).toThrow("Feature matrix table not found");
    const broken =
      "| Feature | Demo scenario | Playwright | Cypress | Manual check |\n| --- | --- | --- | --- | --- |\n| a | b | c |";
    expect(() => parseFeatureMatrix(broken)).toThrow("Malformed feature matrix row 1: | a | b | c |");
  });
});

describe("renderVerification", () => {
  it("writes the manual checklist", () => {
    expect(renderVerification(parseFeatureMatrix(MATRIX))).toBe(
      [
        "# Manual verification",
        "",
        "<!-- Generated from docs/feature-matrix.md by `pnpm verification`. Do not edit by hand. -->",
        "",
        "Check every item on a fresh clone before a release. Automated coverage is listed for context; the boxes are the manual checks.",
        "",
        "## Setup",
        "",
        "1. `pnpm install` and `pnpm build` at the repository root.",
        "2. `cd apps/demo`.",
        "3. Playwright: `pnpm exec playwright install chromium`. Cypress: `pnpm exec cypress install` (needs Google Chrome).",
        "4. AI answers are replayed from `eyeshine/cassettes`: no model or API key is needed.",
        "",
        "## Checklist (2 features)",
        "",
        "### 1. Page capture",
        "",
        "- Scenario: Menu page",
        "- Playwright: `menu.spec.ts` › menu page",
        "- Cypress: same `*.cy.ts`",
        "- [ ] `pnpm e2e`, check passes",
        "",
        "### 2. Escaped | pipe",
        "",
        "- Scenario: —",
        "- Playwright: unit tests",
        "- Cypress: —",
        "- No manual check (covered by the automated tests).",
        "",
      ].join("\n"),
    );
  });
});

describe("main", () => {
  let root;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "eyeshine-verification-"));
    await mkdir(join(root, "docs"));
    await writeFile(join(root, "docs/feature-matrix.md"), MATRIX);
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("writes the file and checks it", async () => {
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await main(["--check"], root)).toBe(1);
    expect(err).toHaveBeenCalledWith("VERIFICATION.md is out of date: run pnpm verification");
    expect(await main([], root)).toBe(0);
    expect(out).toHaveBeenCalledWith("VERIFICATION.md: 2 features");
    const written = await readFile(join(root, "VERIFICATION.md"), "utf8");
    expect(written).toBe(renderVerification(parseFeatureMatrix(MATRIX)));
    expect(await main(["--check"], root)).toBe(0);
    await writeFile(join(root, "VERIFICATION.md"), `${written}edited`);
    expect(await main(["--check"], root)).toBe(1);
  });
});
