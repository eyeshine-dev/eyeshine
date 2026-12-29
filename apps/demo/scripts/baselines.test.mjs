import { describe, expect, it, vi } from "vitest";
import { main } from "./baselines.mjs";

describe("baselines", () => {
  it("disables server reuse and forwards extra Playwright arguments", () => {
    const spawn = vi.fn().mockReturnValue({ status: 0 });

    expect(main(["--project=chromium"], spawn)).toBe(0);

    const [command, args, options] = spawn.mock.calls[0];
    expect(command).toBe("pnpm");
    expect(args).toEqual(["exec", "playwright", "test", "--update-snapshots=all", "--project=chromium"]);
    expect(options.env.DEMO_REUSE_SERVER).toBe("0");
    expect(options.env.DEMO_VARIANT).toBe("");
    expect(options.stdio).toBe("inherit");
  });
});
