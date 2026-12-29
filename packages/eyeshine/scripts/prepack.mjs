// prepack: the package is published from packages/eyeshine, but README.md and LICENSE live at the repository root.
// Copies LICENSE (MIT requires the notice in every copy) and README.md with relative links made absolute (npmjs.com
// would resolve them against packages/eyeshine). The copies are git-ignored.
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pkgDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(pkgDir, "..", "..");
const BASE = "https://github.com/eyeshine-dev/eyeshine/blob/main/";

/** Markdown links and images whose target is relative (not a URL, not an anchor) point at the repository. */
export function absoluteLinks(markdown, base = BASE) {
  return markdown.replace(/(!?\[[^\]]*\]\()([^)\s]+)(\))/g, (match, open, target, close) =>
    /^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(target)
      ? match
      : `${open}${base}${target.replace(/^\.\//, "")}${close}`,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  copyFileSync(join(root, "LICENSE"), join(pkgDir, "LICENSE"));
  writeFileSync(join(pkgDir, "README.md"), absoluteLinks(readFileSync(join(root, "README.md"), "utf8")));
}
