// The tutorial as data: the pages show these files, edits, commands and outputs, and scripts/tutorial.mjs runs them
// against the packed eyeshine package. Neither can drift from the other, in any language.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Runner-specific entries have one variant per runner; the others are shared. */
export const RUNNERS = { playwright: "Playwright", cypress: "Cypress" };

// Astro bundles this module, so its URL is only useful outside a build (which runs from website/).
const own = fileURLToPath(import.meta.url);
const directory = own.endsWith("steps.mjs") ? dirname(own) : join(process.cwd(), "tutorial");
const project = (name, lang) => ({
  name,
  lang,
  code: readFileSync(join(directory, "project", name), "utf8"),
});

const gitignore = (results) => ({
  name: ".gitignore",
  lang: "ini",
  code: `node_modules/\n.eyeshine/\n${results}\n`,
});

export const files = {
  page: project("index.html", "html"),
  gitignore: { playwright: gitignore("test-results/"), cypress: gitignore("cypress/screenshots/") },
  config: { playwright: project("playwright.config.ts", "ts"), cypress: project("cypress.config.js", "js") },
  support: { cypress: project("cypress/support/e2e.js", "js") },
  test: { playwright: project("tests/menu.spec.ts", "ts"), cypress: project("cypress/e2e/menu.cy.js", "js") },
  ai: project("eyeshine.config.ts", "ts"),
};

export const commands = {
  create: "mkdir cat-cafe && cd cat-cafe\nnpm init -y",
  install: {
    playwright: "npm install --save-dev eyeshine @playwright/test\nnpx playwright install chromium",
    cypress: "npm install --save-dev eyeshine cypress\nnpx cypress install",
  },
  test: { playwright: "npx playwright test", cypress: "npx cypress run --browser chrome" },
  updateAll: {
    playwright: "npx playwright test --update-snapshots=all",
    cypress: "EYESHINE_UPDATE=all npx cypress run --browser chrome",
  },
  update: "npx eyeshine update menu--price-list--page",
  report: "npx eyeshine report",
  ui: "npx eyeshine ui --open",
  approve: "npx eyeshine approve --all-pending",
};

const TEST = { playwright: "tests/menu.spec.ts", cypress: "cypress/e2e/menu.cy.js" };
const CHECK = { playwright: "  await expect(page).toMatchVisual(", cypress: "  cy.matchVisual(" };
const both = (edit) => ({ playwright: edit("playwright"), cypress: edit("cypress") });

const OFFER = "Today: two flat whites for the price of one!";
const OTHER_OFFER = "Today: free carrot cake with any large coffee!";
const CLOSED = "Closed until Monday: the cats are on holiday.";
const offer = (text) => `      <p id="offer">${text}</p>\n`;
const TIME = '      <p>It is <time id="clock"></time></p>\n';

const region = `    regions: [
      {
        type: "ai",
        name: "offer",
        selector: "#offer",
        prompt: "A café offer. Any discount or deal is fine; anything else, such as a closing notice, is not.",
      },
    ],
`;

/** Each edit replaces `from` (which appears exactly once in the file) with `to`. */
export const edits = {
  price: {
    file: "index.html",
    from: "        <li><span>Purrccino</span><b>3.80 €</b></li>\n",
    to: "        <li><span>Purrccino</span><b>4.80 €</b></li>\n",
  },
  clock: {
    file: "index.html",
    from: "      <p>Coffee, cake and eleven cats.</p>\n",
    to: `      <p>Coffee, cake and eleven cats.</p>
${TIME}      <script>
        document.querySelector("#clock").textContent = new Date().toLocaleTimeString("en-GB");
      </script>
`,
  },
  ignoreTypo: both((runner) => ({
    file: TEST[runner],
    from: `${CHECK[runner]}"page");\n`,
    to: `${CHECK[runner]}"page", {\n    ignore: ["#clok"],\n  });\n`,
  })),
  ignore: both((runner) => ({
    file: TEST[runner],
    from: '    ignore: ["#clok"],\n',
    to: '    ignore: ["#clock"],\n',
  })),
  // What is ignored needs another check: the visual comparison would accept 99:99:99.
  clockCheck: {
    playwright: {
      file: TEST.playwright,
      from: `${CHECK.playwright}"page", {\n`,
      to: `  const clock = page.locator("#clock");\n  await expect(clock).toHaveText(/^[0-2]\\d:[0-5]\\d:[0-5]\\d$/);\n${CHECK.playwright}"page", {\n`,
    },
    cypress: {
      file: TEST.cypress,
      from: `${CHECK.cypress}"page", {\n`,
      to: `  cy.get("#clock")\n    .invoke("text")\n    .should("match", /^[0-2]\\d:[0-5]\\d:[0-5]\\d$/);\n${CHECK.cypress}"page", {\n`,
    },
  },
  timeout: {
    playwright: {
      file: "playwright.config.ts",
      from: '  reporter: [["list"], ["eyeshine/playwright/reporter"]],\n',
      to: '  timeout: 120_000,\n  reporter: [["list"], ["eyeshine/playwright/reporter"]],\n',
    },
    cypress: {
      file: "cypress.config.js",
      from: "module.exports = defineConfig({\n",
      to: "module.exports = defineConfig({\n  taskTimeout: 120_000,\n",
    },
  },
  offer: { file: "index.html", from: TIME, to: offer(OFFER) + TIME },
  region: both((runner) => ({
    file: TEST[runner],
    from: '    ignore: ["#clock"],\n',
    to: `    ignore: ["#clock"],\n${region}`,
  })),
  otherOffer: { file: "index.html", from: offer(OFFER), to: offer(OTHER_OFFER) },
  closed: { file: "index.html", from: offer(OTHER_OFFER), to: offer(CLOSED) },
  reopen: { file: "index.html", from: offer(CLOSED), to: offer(OTHER_OFFER) },
  // Sub-pixel shift: it must change some pixels with any font and operating system (letter-spacing did nothing on macOS).
  nudge: {
    file: "index.html",
    from: "      h1 { margin: 0; font-size: 44px; }\n",
    to: "      h1 { margin: 0; font-size: 44px; transform: translateX(0.4px); }\n",
  },
};

/**
 * The run: files to write, edits to apply and commands to execute, in the order of the pages. `out` names the recorded
 * output (tutorial/outputs/<runner>/<out>.txt); `expect` is the status eyeshine must give; `ai` is the answer the
 * stand-in model gives when the step needs one (scripts/tutorial.mjs --record asks a real model instead); `firstOnCi`
 * runs on CI with baselines that come from another operating system.
 */
export const steps = [
  { page: 1, write: ["page", "gitignore", "config", "support", "test"] },
  { page: 1, run: "test", out: "1-new", expect: "new" },
  { page: 1, run: "test", out: "1-passed", expect: "passed" },
  { page: 2, edit: "price" },
  { page: 2, run: "test", out: "2-failed", expect: "failed", keep: "failed" },
  { page: 2, run: "update", out: "2-update" },
  { page: 2, run: "test", expect: "passed" },
  { page: 3, edit: "clock" },
  { page: 3, run: "updateAll", expect: "passed" },
  { page: 3, run: "test", out: "3-failed", expect: "failed", wait: 1100, keep: "clock" },
  { page: 3, edit: "ignoreTypo" },
  { page: 3, run: "test", out: "3-typo", expect: "failed", wait: 1100 },
  { page: 3, edit: "ignore" },
  { page: 3, run: "test", expect: "passed", wait: 1100 },
  { page: 3, edit: "clockCheck" },
  { page: 3, run: "test", expect: "passed" },
  { page: 4, write: ["ai"] },
  { page: 4, edit: "timeout" },
  { page: 4, edit: "offer" },
  { page: 4, edit: "region" },
  { page: 4, run: "updateAll", expect: "passed" },
  { page: 4, edit: "otherOffer" },
  { page: 4, run: "test", expect: "passed", ai: "accept", keep: "accepted" },
  { page: 4, edit: "closed" },
  { page: 4, run: "test", out: "4-rejected", expect: "ai-rejected", ai: "reject", keep: "rejected" },
  { page: 4, edit: "reopen" },
  { page: 5, edit: "nudge" },
  { page: 5, run: "test", out: "5-rescued", expect: "ai-rescued", ai: "rescue", keep: "rescued" },
  { page: 5, run: "approve", out: "5-approve" },
  // The ignored clock has moved on: the approval must hold, and without asking the model again (no `ai` answer).
  { page: 5, run: "test", out: "5-approved", expect: "ai-rescued", wait: 1100 },
  { page: 5, run: "update", out: "5-update" },
  { page: 5, run: "test", expect: "passed" },
  { page: 6, run: "test", out: "6-first-run", expect: "failed", firstOnCi: true, keep: "first-ci-run" },
];

/** The files of the project (by name) right before an edit is applied. */
export function projectAt(editId, runner) {
  const pick = (entry) =>
    typeof entry === "object" && ("playwright" in entry || "cypress" in entry) ? entry[runner] : entry;
  const project = {};
  for (const step of steps) {
    if (step.edit === editId) return project;
    for (const id of step.write ?? []) {
      const file = pick(files[id]);
      if (file) project[file.name] = file.code;
    }
    if (step.edit) {
      const { file, from, to } = pick(edits[step.edit]);
      project[file] = project[file].replace(from, to);
    }
  }
  throw new Error(`Edit "${editId}" is not part of the tutorial`);
}
