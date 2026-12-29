import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hashParts, sha256Hex, shortHash } from "./hash";

const raw = (data: Uint8Array | string) => createHash("sha256").update(data).digest();

describe("sha256Hex", () => {
  it("hashes strings as UTF-8", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex("café")).toBe(raw(Buffer.from("café", "utf8")).toString("hex"));
  });

  it("hashes bytes", () => {
    expect(sha256Hex(new Uint8Array([97, 98, 99]))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("returns lowercase hex of length 64", () => {
    expect(sha256Hex("x")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("hashParts", () => {
  it("hashes the concatenation of the raw digests of every part", () => {
    const expected = createHash("sha256")
      .update(Buffer.concat([raw("ab"), raw(new Uint8Array([1, 2, 3]))]))
      .digest("hex");
    expect(hashParts(["ab", new Uint8Array([1, 2, 3])])).toBe(expected);
  });

  it("is sensitive to part boundaries and order", () => {
    expect(hashParts(["ab", "c"])).not.toBe(hashParts(["a", "bc"]));
    expect(hashParts(["a", "b"])).not.toBe(hashParts(["b", "a"]));
  });

  it("treats strings and their UTF-8 bytes the same", () => {
    expect(hashParts(["hi"])).toBe(hashParts([new Uint8Array([104, 105])]));
  });

  it("hashes an empty list as the empty byte string", () => {
    expect(hashParts([])).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });
});

describe("shortHash", () => {
  it("keeps the first 12 characters by default", () => {
    expect(shortHash("abcdef1234567890")).toBe("abcdef123456");
  });

  it("accepts a custom length", () => {
    expect(shortHash("abcdef1234567890", 4)).toBe("abcd");
  });
});
