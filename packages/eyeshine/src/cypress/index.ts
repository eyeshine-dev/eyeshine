/// <reference types="cypress" />
// Browser side of the Cypress adapter: the `cy.matchVisual()` command. Import it from the support file:
//
//   // cypress/support/e2e.ts
//   import "eyeshine/cypress";
//
// The command stabilises the page, measures the selectors used by region rules, takes a Cypress screenshot and asks
// the node side (eyeshine/cypress/plugin) to compare it. Only types are imported here: this file runs in the browser.

import type { MeasuredRect, RegionRuleInput } from "../core/schema/regions";
import type { CypressCheckResult, CypressPrepared } from "./plugin";

export interface MatchVisualOptions {
  /** Region rules for this check (in addition to the regions sidecar file). */
  regions?: RegionRuleInput[];
  /** Shorthand for `{ type: "ignore", selector }` rules. */
  ignore?: string[];
  /** Capture the full scrollable page (pages only). */
  fullPage?: boolean;
  /** Per-check override of `comparison.threshold`. */
  threshold?: number;
  /** Per-check override of `comparison.maxDiffRatio`. */
  maxDiffRatio?: number;
  /** Screenshot timeout in ms. */
  timeout?: number;
}

declare global {
  namespace Cypress {
    interface Chainable<Subject> {
      /** Compares the page (or the subject element) with its baseline. */
      matchVisual(name?: string, options?: MatchVisualOptions): Chainable<Subject>;
      matchVisual(options: MatchVisualOptions): Chainable<Subject>;
    }
  }
}

const FREEZE_CSS =
  "*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition-duration:0s!important;transition-delay:0s!important;scroll-behavior:auto!important}";
const CARET_CSS = "*{caret-color:transparent!important}";
/**
 * Cypress captures without scrollbars; hiding them while measuring keeps one layout for the selector rects and the
 * screenshot (a visible scrollbar narrows the page and shifts centred content). Headless Playwright hides them too.
 */
const NO_SCROLLBAR_CSS = "html{scrollbar-width:none!important}::-webkit-scrollbar{display:none!important}";

type Rect = MeasuredRect;

/** How far a box shadow reaches on each side; the same as in playwright/capture.ts. */
function shadowOf(boxShadow: string): NonNullable<Rect["shadow"]> {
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
}

/** CSS rects of every visible match of each selector, relative to the capture origin. */
function measure(
  win: Window,
  selectors: readonly string[],
  origin: { x: number; y: number },
): Record<string, Rect[]> {
  const out: Record<string, Rect[]> = {};
  for (const selector of selectors) {
    const rects: Rect[] = [];
    for (const el of Array.from(win.document.querySelectorAll(selector))) {
      const r = el.getBoundingClientRect();
      const style = win.getComputedStyle(el);
      if (r.width <= 0 || r.height <= 0 || style.visibility === "hidden" || style.display === "none")
        continue;
      const x = r.left - origin.x;
      const y = r.top - origin.y;
      if (x + r.width <= 0 || y + r.height <= 0) continue;
      rects.push({
        x: Math.max(0, x),
        y: Math.max(0, y),
        width: r.width + Math.min(0, x),
        height: r.height + Math.min(0, y),
        ...(style.boxShadow !== "none" ? { shadow: shadowOf(style.boxShadow) } : {}),
      });
    }
    out[selector] = rects;
  }
  return out;
}

/**
 * Full-page captures are stitched from scrolled viewport screenshots, which repeats `position: fixed` elements in
 * every segment and moves `position: sticky` ones. Like Playwright's full-page capture, keep them where they are with
 * the page scrolled to the top: fixed elements become absolute at that document position, sticky ones return to the
 * normal flow. Returns a function that restores the original inline styles.
 */
export function pinFixedElements(win: Window): () => void {
  win.scrollTo(0, 0);
  const restore: Array<() => void> = [];
  const keep = (el: HTMLElement) => {
    const original = el.getAttribute("style");
    restore.push(() => {
      if (original === null) el.removeAttribute("style");
      else el.setAttribute("style", original);
    });
  };
  const fixed: Array<{ el: HTMLElement; rect: DOMRect }> = [];
  for (const el of Array.from(win.document.querySelectorAll<HTMLElement>("body *"))) {
    const position = win.getComputedStyle(el).position;
    if (position === "fixed") {
      fixed.push({ el, rect: el.getBoundingClientRect() });
    } else if (position === "sticky") {
      keep(el);
      el.style.setProperty("position", "relative", "important");
      for (const side of ["top", "bottom", "left", "right"]) el.style.setProperty(side, "auto", "important");
    }
  }
  // Anchor each element to its nearer horizontal edge: the scrollbar disappears while Cypress captures, which widens
  // the page, and an element pinned to the right edge must stay at the same distance from it.
  const width = win.document.documentElement.clientWidth;
  for (const { el, rect } of fixed) {
    keep(el);
    const set = (prop: string, value: string) => el.style.setProperty(prop, value, "important");
    const anchorRight = rect.left + rect.width / 2 > width / 2;
    set("position", "absolute");
    set("bottom", "auto");
    set("margin", "0");
    set("width", `${rect.width}px`);
    set("height", `${rect.height}px`);
    set("top", `${rect.top}px`);
    set(anchorRight ? "left" : "right", "auto");
    set(anchorRight ? "right" : "left", `${anchorRight ? width - rect.right : rect.left}px`);
    // The containing block may not be the document: correct by the measured offset.
    const now = el.getBoundingClientRect();
    set("top", `${2 * rect.top - now.top}px`);
    if (anchorRight) set("right", `${width - rect.right + (now.right - rect.right)}px`);
    else set("left", `${2 * rect.left - now.left}px`);
  }
  return () => {
    for (const undo of restore.reverse()) undo();
  };
}

function stylesheet(prepared: CypressPrepared): string {
  const { stabilize } = prepared;
  const hide = stabilize.hide.map((selector) => `${selector}{visibility:hidden!important}`);
  return [
    NO_SCROLLBAR_CSS,
    stabilize.animations === "disabled" ? FREEZE_CSS : "",
    stabilize.caret === "hide" ? CARET_CSS : "",
    stabilize.css ?? "",
    ...hide,
  ]
    .filter(Boolean)
    .join("\n");
}

let shotCounter = 0;

/** Checks of each test so far, by name. This module runs again with every execution of a spec, so it starts at zero. */
const counters = new Map<string, number>();

type MatchVisualCommand = (
  subject: JQuery<HTMLElement> | undefined,
  nameOrOptions?: string | MatchVisualOptions,
  maybeOptions?: MatchVisualOptions,
) => unknown;

/** `Cypress.Commands.add` with a plain signature (the overloads of the official types reject optional subjects). */
const addCommand = Cypress.Commands.add as unknown as (
  name: string,
  options: { prevSubject: "optional" },
  fn: MatchVisualCommand,
) => void;

const matchVisual: MatchVisualCommand = (subject, nameOrOptions, maybeOptions) => {
  const name = typeof nameOrOptions === "string" ? nameOrOptions : undefined;
  const options = (typeof nameOrOptions === "object" ? nameOrOptions : maybeOptions) ?? {};
  const element = subject && subject.length > 0 ? subject : null;
  const { titlePath } = Cypress.currentTest;
  const retry = (Cypress as unknown as { currentRetry?: number }).currentRetry ?? 0;
  const counter = JSON.stringify([titlePath, retry, name ?? null]);
  const index = counters.get(counter) ?? 0;
  counters.set(counter, index + 1);
  const target = {
    spec: Cypress.spec.relative,
    titlePath,
    retry,
    ...(name !== undefined ? { name } : {}),
    index,
    options: {
      ...(options.regions ? { regions: options.regions } : {}),
      ...(options.ignore ? { ignore: options.ignore } : {}),
      ...(options.threshold !== undefined ? { threshold: options.threshold } : {}),
      ...(options.maxDiffRatio !== undefined ? { maxDiffRatio: options.maxDiffRatio } : {}),
    },
  };
  const log = Cypress.log({
    name: "matchVisual",
    displayName: "eyeshine",
    message: name ?? "",
    autoEnd: false,
  });

  // Commands run in order; values flow through these variables.
  let prepared: CypressPrepared | undefined;
  let win: Window | undefined;
  let style: HTMLStyleElement | undefined;
  let selectorRects: Record<string, Rect[]> = {};
  let unmatchedSelectors: string[] = [];
  let screenshotPath = "";
  let unpin: (() => void) | undefined;
  shotCounter += 1;
  const shotName = `eyeshine/${Date.now()}-${shotCounter}`;

  cy.task<CypressPrepared>("eyeshine:prepare", target, { log: false }).then((value) => {
    prepared = value;
  });
  cy.window({ log: false }).then((value) => {
    win = value;
    style = value.document.createElement("style");
    style.setAttribute("data-eyeshine", "");
    style.textContent = prepared ? stylesheet(prepared) : "";
    value.document.head.appendChild(style);
    if (element) element[0]?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const fonts = prepared?.stabilize.waitForFonts ? value.document.fonts.ready.then(() => true) : true;
    return cy.wrap(fonts, { log: false }).wait(prepared?.stabilize.settleMs ?? 0, { log: false });
  });
  cy.window({ log: false }).then((value) => {
    let origin = { x: 0, y: 0 };
    if (element) {
      const box = element[0]?.getBoundingClientRect();
      origin = { x: box?.left ?? 0, y: box?.top ?? 0 };
    } else if (options.fullPage) {
      unpin = pinFixedElements(value);
      origin = { x: -value.scrollX, y: -value.scrollY };
    }
    const selectors = prepared?.selectors ?? [];
    selectorRects = measure(value, selectors, origin);
    unmatchedSelectors = selectors.filter((selector) => value.document.querySelector(selector) === null);
  });

  const shotOptions: Partial<Cypress.ScreenshotOptions & Cypress.Loggable & Cypress.Timeoutable> = {
    capture: options.fullPage ? "fullPage" : "viewport",
    overwrite: true,
    scale: false,
    disableTimersAndAnimations: true,
    log: false,
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
    onAfterScreenshot: (_el, props) => {
      screenshotPath = props.path;
    },
  };
  if (element) cy.wrap(element, { log: false }).screenshot(shotName, shotOptions);
  else cy.screenshot(shotName, shotOptions);

  return cy
    .wrap(null, { log: false })
    .then(() => {
      style?.remove();
      unpin?.();
      if (!prepared) throw new Error("eyeshine: the prepare task returned nothing");
      return cy.task<CypressCheckResult>(
        "eyeshine:check",
        {
          ...target,
          id: prepared.id,
          screenshotPath,
          dpr: win?.devicePixelRatio ?? 1,
          selectorRects,
          unmatchedSelectors,
          browser: Cypress.browser.name,
          viewport: { width: Cypress.config("viewportWidth"), height: Cypress.config("viewportHeight") },
        },
        { log: false },
      );
    })
    .then((result) => {
      log.set({ message: `${name ?? result.id}: ${result.status}`, consoleProps: () => result });
      if (!result.pass) {
        log.error(new Error(result.message));
        throw new Error(result.message);
      }
      log.end();
      return subject;
    });
};

addCommand("matchVisual", { prevSubject: "optional" }, matchVisual);
