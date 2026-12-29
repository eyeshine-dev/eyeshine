import { expect, it } from "vitest";
import { compareIds } from "./compare-ids";

it("orders ids by their numbers, and always in the same way", () => {
  const ids = ["home_10", "menu", "home", "home_2", "home--b", "home--a"];
  const sorted = [...ids].sort(compareIds);
  expect(sorted.indexOf("home_2")).toBeLessThan(sorted.indexOf("home_10"));
  expect(sorted.indexOf("home--a")).toBeLessThan(sorted.indexOf("home--b"));
  expect(sorted.at(-1)).toBe("menu");
  expect([...ids].reverse().sort(compareIds)).toEqual(sorted);
  expect([compareIds("a01", "a1"), compareIds("a1", "a01"), compareIds("a", "a")]).toEqual([-1, 1, 0]);
});
