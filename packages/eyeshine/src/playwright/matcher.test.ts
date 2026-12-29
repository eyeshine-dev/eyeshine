import { describe, expect, it } from "vitest";
import { fileStem } from "./matcher";

describe("fileStem", () => {
  it("keeps existing spec stems and ignores only BDD feature suffixes", () => {
    expect(fileStem("e2e/home.spec.ts")).toBe("home");
    expect(fileStem(".features-gen/home.feature.spec.js")).toBe("home");
    expect(fileStem("home.feature")).toBe("home");
    expect(fileStem("login.feature.spec.ts")).toBe("login.feature");
    expect(fileStem("search.feature.flags.spec.ts")).toBe("search.feature.flags");
  });
});
