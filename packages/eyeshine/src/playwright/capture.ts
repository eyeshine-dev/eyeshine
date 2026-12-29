// Screenshot capture for Playwright: stabilisation, selector measurement and environment detection.
import type { Locator, Page } from "@playwright/test";
import type { Capture } from "../core/check";
import type { ResolvedConfig } from "../core/schema/config";
import type { MeasuredRect } from "../core/schema/regions";

export interface CaptureOptions {
  stabilize: ResolvedConfig["stabilize"];
  /** CSS selectors whose rects must be measured for region rules. */
  selectors: readonly string[];
  /** Full scrollable page instead of the viewport (pages only). */
  fullPage?: boolean;
  timeout?: number;
}

const FREEZE_CSS = `*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition-duration:0s!important;transition-delay:0s!important;scroll-behavior:auto!important}`;

/** True when the value is a Playwright Locator (duck-typed to avoid importing runtime classes). */
export function isLocator(target: Page | Locator): target is Locator {
  return typeof (target as Locator).boundingBox === "function" && typeof (target as Page).goto !== "function";
}

/** Stylesheet applied while capturing: user CSS plus `visibility: hidden` for every `hide` selector. */
export function captureStyle(stabilize: ResolvedConfig["stabilize"]): string {
  const hide = stabilize.hide.map((selector) => `${selector}{visibility:hidden!important}`).join("\n");
  return [stabilize.css ?? "", hide].filter(Boolean).join("\n");
}

function browserName(page: Page): string {
  return page.context().browser()?.browserType().name() ?? "chromium";
}

/** Captures `target` and measures what the comparison needs. */
export async function capture(target: Page | Locator, options: CaptureOptions): Promise<Capture> {
  const locator = isLocator(target) ? target : null;
  const page = locator ? locator.page() : (target as Page);
  const { stabilize } = options;

  const freeze =
    stabilize.animations === "disabled"
      ? await page.addStyleTag({ content: FREEZE_CSS }).catch(() => null)
      : null;
  try {
    if (stabilize.waitForFonts) {
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
    }
    if (locator) await locator.scrollIntoViewIfNeeded({ timeout: options.timeout });
    if (stabilize.settleMs > 0) await page.waitForTimeout(stabilize.settleMs);

    const origin = locator ? await locator.boundingBox({ timeout: options.timeout }) : null;
    const mode = locator ? "element" : options.fullPage ? "document" : "viewport";
    const measured = await page.evaluate(
      ({ selectors, mode, origin }) => {
        type Side = "top" | "right" | "bottom" | "left";
        type Box = { x: number; y: number; width: number; height: number; shadow?: Record<Side, number> };
        const out: Record<string, Box[]> = {};
        // How far a box shadow reaches on each side; the same as in cypress/index.ts (this function runs in the page).
        const shadowOf = (boxShadow: string): Record<Side, number> => {
          const side = { top: 0, right: 0, bottom: 0, left: 0 };
          for (const layer of boxShadow.split(/,(?![^(]*\))/)) {
            const [x, y, blur, spread] = (layer.match(/-?[\d.]+px/g) ?? []).map(Number.parseFloat);
            if (layer.includes("inset") || x === undefined || y === undefined) continue;
            const reach = (blur ?? 0) + (spread ?? 0);
            side.top = Math.max(side.top, reach - y);
            side.right = Math.max(side.right, reach + x);
            side.bottom = Math.max(side.bottom, reach + y);
            side.left = Math.max(side.left, reach - x);
          }
          return side;
        };
        const unmatched: string[] = [];
        const ox = mode === "element" ? (origin?.x ?? 0) : mode === "document" ? -window.scrollX : 0;
        const oy = mode === "element" ? (origin?.y ?? 0) : mode === "document" ? -window.scrollY : 0;
        for (const selector of selectors) {
          out[selector] = [];
          const elements = Array.from(document.querySelectorAll(selector));
          if (elements.length === 0) unmatched.push(selector);
          for (const el of elements) {
            const r = el.getBoundingClientRect();
            const style = window.getComputedStyle(el);
            if (r.width <= 0 || r.height <= 0 || style.visibility === "hidden" || style.display === "none")
              continue;
            const x = r.left - ox;
            const y = r.top - oy;
            if (x + r.width <= 0 || y + r.height <= 0) continue;
            out[selector].push({
              x: Math.max(0, x),
              y: Math.max(0, y),
              width: r.width + Math.min(0, x),
              height: r.height + Math.min(0, y),
              ...(style.boxShadow !== "none" ? { shadow: shadowOf(style.boxShadow) } : {}),
            });
          }
        }
        return { rects: out, unmatched };
      },
      { selectors: [...options.selectors], mode, origin },
    );

    const style = captureStyle(stabilize);
    const common = {
      animations: stabilize.animations,
      caret: stabilize.caret,
      scale: "device" as const,
      timeout: options.timeout,
      ...(style ? { style } : {}),
    };
    // The VS Code debugger can leave locator highlights visible; screenshots without a mask do not clear them.
    // Guard the call for Playwright versions that predate the public hideHighlight API.
    if (typeof page.hideHighlight === "function") await page.hideHighlight();
    const png = locator
      ? await locator.screenshot(common)
      : await (target as Page).screenshot({ ...common, fullPage: options.fullPage ?? false });
    const dpr = await page.evaluate(() => window.devicePixelRatio);
    const viewport =
      page.viewportSize() ??
      (await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })));

    return {
      png: new Uint8Array(png),
      dpr,
      selectorRects: measured.rects as Record<string, MeasuredRect[]>,
      unmatchedSelectors: measured.unmatched,
      environment: { browser: browserName(page), viewport, platform: process.platform },
    };
  } finally {
    if (freeze) await freeze.evaluate((node) => (node as Element).remove()).catch(() => undefined);
  }
}
