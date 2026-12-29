import { describe, expect, it } from "vitest";
import { absoluteLinks } from "./prepack.mjs";

describe("absoluteLinks", () => {
  it("points relative links at the repository and keeps the rest", () => {
    const base = "https://github.com/o/r/blob/main/";
    expect(
      absoluteLinks(
        "[docs](docs/github.md) [cfg](./apps/demo/eyeshine.config.ts) [web](https://x.dev) [top](#install) [mail](mailto:a@b.c) ![img](docs/a.png) [lic](LICENSE)",
        base,
      ),
    ).toBe(
      `[docs](${base}docs/github.md) [cfg](${base}apps/demo/eyeshine.config.ts) [web](https://x.dev) [top](#install) [mail](mailto:a@b.c) ![img](${base}docs/a.png) [lic](${base}LICENSE)`,
    );
  });
});
