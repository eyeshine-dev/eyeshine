import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { absoluteLinks } from "./prepack.mjs";

describe("absoluteLinks", () => {
  const [pages, files] = ["https://github.com/o/r/blob/main/", "https://raw.githubusercontent.com/o/r/main/"];

  it("points relative links at the repository and keeps the rest", () => {
    expect(
      absoluteLinks(
        "[docs](docs/github.md) [cfg](./apps/demo/eyeshine.config.ts) [web](https://x.dev) [top](#install) [mail](mailto:a@b.c) ![img](docs/a.png) [lic](LICENSE)",
        pages,
        files,
      ),
    ).toBe(
      `[docs](${pages}docs/github.md) [cfg](${pages}apps/demo/eyeshine.config.ts) [web](https://x.dev) [top](#install) [mail](mailto:a@b.c) ![img](${files}docs/a.png) [lic](${pages}LICENSE)`,
    );
  });

  it("does the same in HTML", () => {
    const html =
      '<a href="LICENSE"><img src="docs/a.svg" alt="A" width="100%"></a> <img alt="b" src="https://x.dev/b.svg">';
    expect(absoluteLinks(html, pages, files)).toBe(
      `<a href="${pages}LICENSE"><img src="${files}docs/a.svg" alt="A" width="100%"></a> <img alt="b" src="https://x.dev/b.svg">`,
    );
  });

  it("leaves no relative target in the README, and every file exists", () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
    const readme = absoluteLinks(readFileSync(join(root, "README.md"), "utf8"));
    const targets = [...readme.matchAll(/\]\(([^)\s]+)\)|(?:href|src)="([^"]+)"/g)].map((m) => m[1] ?? m[2]);
    expect(targets.filter((target) => !/^(?:https:|#)/.test(target))).toEqual([]);
    const own =
      /^https:\/\/(?:raw\.githubusercontent\.com\/eyeshine-dev\/eyeshine|github\.com\/eyeshine-dev\/eyeshine\/blob)\/main\/([^#]+)/;
    const paths = targets.flatMap((target) => target.match(own)?.[1] ?? []);
    expect(paths.length).toBeGreaterThan(5);
    expect(paths.filter((path) => !existsSync(join(root, path)))).toEqual([]);
  });
});
