// prepack: the package is published from packages/eyeshine, but README.md and LICENSE live at the repository root.
// Copies LICENSE (MIT requires the notice in every copy) and README.md with relative links made absolute (npmjs.com
// would resolve them against packages/eyeshine). The copies are git-ignored.
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pkgDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(pkgDir, "..", "..");
const REPOSITORY = "eyeshine-dev/eyeshine";
const PAGES = `https://github.com/${REPOSITORY}/blob/main/`;
/** GitHub's page of a picture is not the picture. */
const FILES = `https://raw.githubusercontent.com/${REPOSITORY}/main/`;

/**
 * Relative targets (not a URL, not an anchor) point at the repository: links at the page of the file, and pictures at the
 * file. Both in Markdown and in the HTML of the README (`href`, `src`).
 */
export function absoluteLinks(markdown, pages = PAGES, files = FILES) {
  const absolute = (base, target) =>
    /^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(target) ? target : `${base}${target.replace(/^\.\//, "")}`;
  return markdown
    .replace(/(!?)(\[[^\]]*\]\()([^)\s]+)(\))/g, (_, picture, open, target, close) =>
      [picture, open, absolute(picture ? files : pages, target), close].join(""),
    )
    .replace(/(<[a-z][^>]*?\s)(href|src)="([^"]+)"/g, (_, open, attribute, target) =>
      [open, `${attribute}="`, absolute(attribute === "src" ? files : pages, target), '"'].join(""),
    );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  copyFileSync(join(root, "LICENSE"), join(pkgDir, "LICENSE"));
  writeFileSync(join(pkgDir, "README.md"), absoluteLinks(readFileSync(join(root, "README.md"), "utf8")));
}
