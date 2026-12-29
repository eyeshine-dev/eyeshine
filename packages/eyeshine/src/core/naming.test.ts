import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  baseCheckId,
  buildCheckId,
  buildFingerprint,
  sanitizeFileSegment,
  slugify,
  variantOf,
} from "./naming";

const sha8 = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 8);

describe("slugify", () => {
  it.each([
    ["Hello World", "hello-world"],
    ["  Añadir café al carrito!! ", "anadir-cafe-al-carrito"],
    ["Ünïcödé — test", "unicode-test"],
    ["a___b", "a-b"],
    ["Test 001", "test-001"],
    ["ÁÉÍ", "aei"],
    ["ﬁle", "file"],
    ["--already--slugged--", "already-slugged"],
  ])("slugify(%j) = %j", (input, expected) => {
    expect(slugify(input)).toBe(expected);
  });

  it("returns 'unnamed' for an empty text", () => {
    expect(slugify("")).toBe("unnamed");
  });

  it("spells the Latin letters that have no accent to remove", () => {
    expect(slugify("Straße, cœur, smørrebrød, Łódź")).toBe("strasse-coeur-smorrebrod-lodz");
  });

  it("tells apart titles in other alphabets, whatever their Unicode form", () => {
    expect(slugify("予約")).toBe(sha8("予約"));
    expect(slugify("確認")).not.toBe(slugify("予約"));
    expect(slugify("Menú 予約")).toBe(`menu-${sha8("Menú 予約")}`);
    expect(slugify("Заказ 7")).toBe(`7-${sha8("Заказ 7")}`);
    expect(slugify("が")).toBe(slugify("か\u3099"));
    expect(slugify("!!!")).not.toBe(slugify("???"));
  });

  it("tells apart long texts with the same start, within the length", () => {
    const [a, b] = [slugify(`${"a".repeat(100)}1`), slugify(`${"a".repeat(100)}2`)];
    expect([a.length, b.length]).toEqual([80, 80]);
    expect(a).not.toBe(b);
    expect(slugify("a".repeat(80))).toBe("a".repeat(80));
    expect(slugify("abcdefghij-klmnopqrstuv", 20)).toBe(`abcdefghij-${sha8("abcdefghij-klmnopqrstuv")}`);
  });

  it("only produces [a-z0-9-]", () => {
    expect(slugify("Ça va? ¡Sí! 100% <ok> @home")).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });
});

describe("buildCheckId", () => {
  it("joins slugified title path and name with '--'", () => {
    expect(buildCheckId(["Checkout", "pays with card"], "summary")).toBe("checkout--pays-with-card--summary");
  });

  it("works without a name", () => {
    expect(buildCheckId(["Home"])).toBe("home");
  });

  it("skips empty segments", () => {
    expect(buildCheckId(["", "Cart"], "Total")).toBe("cart--total");
    expect(buildCheckId(["Home"], "")).toBe("home");
  });

  it("appends the 1-based position when index > 0", () => {
    expect(buildCheckId(["Home"], undefined, 0)).toBe("home");
    expect(buildCheckId(["Home"], undefined, 1)).toBe("home_2");
    expect(buildCheckId(["Home"], undefined, 2)).toBe("home_3");
  });

  it("never confuses the second check with one named 2", () => {
    expect(buildCheckId(["Home"], "2")).toBe("home--2");
    expect(buildCheckId(["Home"], "2", 1)).toBe("home--2_2");
  });

  it("shortens long ids to 120 characters, with a hash and the counter in sight", () => {
    const full = `${"x".repeat(70)}--${"y".repeat(70)}`;
    const title = ["x".repeat(70), "y".repeat(70)];
    expect(buildCheckId(title)).toBe(`${full.slice(0, 111)}-${sha8(full)}`);
    expect(buildCheckId(title, undefined, 1)).toBe(`${full.slice(0, 109)}-${sha8(full)}_2`);
    expect(buildCheckId(title, undefined, 1)).toHaveLength(120);
    // The regions editor takes ids that are file names as they are.
    expect(sanitizeFileSegment(buildCheckId(title, undefined, 99))).toBe(buildCheckId(title, undefined, 99));
  });

  it("removes trailing dashes left by the cut before adding the hash", () => {
    const parts = ["a".repeat(80), "b".repeat(28), "c".repeat(20)];
    const full = parts.join("--");
    expect(buildCheckId(parts)).toBe(`${"a".repeat(80)}--${"b".repeat(28)}-${sha8(full)}`);
  });

  it("keeps ids of exactly 120 characters untouched", () => {
    expect(buildCheckId(["x".repeat(59), "y".repeat(59)])).toBe(`${"x".repeat(59)}--${"y".repeat(59)}`);
  });
});

describe("variants", () => {
  it("names the project and the repetition", () => {
    expect([variantOf(""), variantOf("Mobile Safari"), variantOf("", 1), variantOf("chromium", 2)]).toEqual([
      undefined,
      "mobile-safari",
      "repeat-2",
      "chromium-repeat-3",
    ]);
    expect(variantOf("p".repeat(60))).toHaveLength(28);
  });

  it("finds the id that the variants share", () => {
    expect(baseCheckId({ id: "home--title.mobile", variant: "mobile" })).toBe("home--title");
    expect(baseCheckId({ id: "home--title" })).toBe("home--title");
    expect(baseCheckId({ id: "home--title", variant: "mobile" })).toBe("home--title");
  });
});

describe("buildFingerprint", () => {
  const base = { browser: "chromium", viewport: { width: 1280, height: 720 }, dpr: 2, platform: "linux" };

  it("builds the full fingerprint", () => {
    expect(buildFingerprint(base)).toBe("chromium-1280x720@2x-linux");
  });

  it.each([
    [1, "chromium-1280x720@1x-linux"],
    [1.5, "chromium-1280x720@1.5x-linux"],
    [1.25, "chromium-1280x720@1.25x-linux"],
    [1.3333333, "chromium-1280x720@1.33x-linux"],
    [3, "chromium-1280x720@3x-linux"],
  ])("formats dpr %s", (dpr, expected) => {
    expect(buildFingerprint({ ...base, dpr })).toBe(expected);
  });

  it.each([
    ["darwin", "macos"],
    ["win32", "windows"],
    ["linux", "linux"],
    ["FreeBSD 14", "freebsd-14"],
  ])("maps platform %s to %s", (platform, expected) => {
    expect(buildFingerprint({ ...base, platform })).toBe(`chromium-1280x720@2x-${expected}`);
  });

  it("slugifies the browser", () => {
    expect(buildFingerprint({ ...base, browser: "Chrome Headless" })).toBe(
      "chrome-headless-1280x720@2x-linux",
    );
    expect(buildFingerprint({ ...base, browser: "WebKit" })).toBe("webkit-1280x720@2x-linux");
  });

  it("omits excluded parts", () => {
    expect(buildFingerprint(base, { platform: false })).toBe("chromium-1280x720@2x");
    expect(buildFingerprint(base, { dpr: false })).toBe("chromium-1280x720-linux");
    expect(buildFingerprint(base, { viewport: false })).toBe("chromium-2x-linux");
    expect(buildFingerprint(base, { browser: false })).toBe("1280x720@2x-linux");
  });

  it("returns 'default' when everything is excluded", () => {
    expect(buildFingerprint(base, { browser: false, viewport: false, dpr: false, platform: false })).toBe(
      "default",
    );
  });
});

describe("sanitizeFileSegment", () => {
  it("replaces forbidden characters", () => {
    expect(sanitizeFileSegment('a<b>c:d"e/f\\g|h?i*j')).toBe("a_b_c_d_e_f_g_h_i_j");
  });

  it("replaces control characters", () => {
    expect(sanitizeFileSegment("\u0001abc\u001f")).toBe("_abc_");
  });

  it("removes trailing dots and spaces", () => {
    expect(sanitizeFileSegment("name. . ")).toBe("name");
  });

  it.each([
    ["CON", "_CON"],
    ["con.txt", "_con.txt"],
    ["COM1", "_COM1"],
    ["LPT9.png", "_LPT9.png"],
    ["nul", "_nul"],
  ])("prefixes reserved Windows name %s", (input, expected) => {
    expect(sanitizeFileSegment(input)).toBe(expected);
  });

  it.each(["CONSOLE", "COM10", "icon"])("keeps non-reserved name %s", (input) => {
    expect(sanitizeFileSegment(input)).toBe(input);
  });

  it("keeps unicode", () => {
    expect(sanitizeFileSegment("café ☕")).toBe("café ☕");
  });

  it("cuts to 120 characters", () => {
    expect(sanitizeFileSegment("x".repeat(200))).toBe("x".repeat(120));
  });

  it("never returns an empty string", () => {
    expect(sanitizeFileSegment("")).toBe("_");
    expect(sanitizeFileSegment("...")).toBe("_");
  });
});
