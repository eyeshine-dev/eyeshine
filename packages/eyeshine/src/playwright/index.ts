// Playwright entry point: `import { expect, test } from "eyeshine/playwright"`.
import { expect as baseExpect, test } from "@playwright/test";
import { toMatchVisual } from "./matcher";

export type { MatchVisualOptions } from "./matcher";

/** Playwright's `expect` extended with `toMatchVisual`. */
export const expect = baseExpect.extend({ toMatchVisual });
export { test };
