// Order of check ids in lists. Without imports: the review UI also uses it, in the browser.
const NATURAL = new Intl.Collator("en", { numeric: true });

/** Compares two ids as a person would: "home_2" comes before "home_10". */
export function compareIds(a: string, b: string): number {
  return NATURAL.compare(a, b) || (a < b ? -1 : Number(a > b));
}
