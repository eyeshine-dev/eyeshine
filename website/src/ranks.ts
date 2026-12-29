// From kitten to tiger: the rank of each page of the tutorial, in the order of the sidebar.
export const RANKS = ["kitten", "mouser", "zen", "lynx", "panther", "tiger"] as const;
export type Rank = (typeof RANKS)[number];

/** Slugs of the pages, without the language. */
export const STEPS = [
  "1-first-baseline",
  "2-catch-a-change",
  "3-moving-parts",
  "4-ai-rules",
  "5-review",
  "6-pull-requests",
] as const;
