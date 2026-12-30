<p align="center">
  <a href="https://eyeshine-dev.github.io/eyeshine/"><img src="docs/assets/banner.svg" alt="eyeshine: visual testing for Playwright and Cypress" width="100%"></a>
</p>

<p align="center">
  <strong>See what changed on your pages. Let an AI explain it. You decide.</strong>
</p>

<p align="center">
  <a href="https://eyeshine-dev.github.io/eyeshine/tutorial/1-first-baseline/">Tutorial: from kitten to tiger</a> ·
  <a href="https://eyeshine-dev.github.io/eyeshine/reference/configuration/">Reference</a> ·
  <a href="https://eyeshine-dev.github.io/eyeshine/sample-report/">A real report</a>
</p>

<p align="center">
  🌐 Website and tutorial in
  <a href="https://eyeshine-dev.github.io/eyeshine/">English</a>,
  <a href="https://eyeshine-dev.github.io/eyeshine/es/">Español</a> and
  <a href="https://eyeshine-dev.github.io/eyeshine/fr/">Français</a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/eyeshine"><img src="https://img.shields.io/npm/v/eyeshine?labelColor=17333a&color=ff8a6b" alt="npm version"></a>
  <a href="https://github.com/eyeshine-dev/eyeshine/actions/workflows/ci.yml"><img src="https://github.com/eyeshine-dev/eyeshine/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-58dcc4?labelColor=17333a" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/Node.js-22.12%2B-ffcf5a?labelColor=17333a" alt="Node.js 22.12 or newer">
</p>

![A review: the baseline, the new capture and their differences, what the AI says about them, and the approval](docs/assets/review.gif)

- **Deterministic first.** A perceptual pixel diff decides. Regions can be ignored, tolerated or allowed to move.
- **AI that explains, never silently decides.** Regions can carry rules in plain words ("the promo text may change but
  must stay a discount in euros"). When the AI thinks a failing screenshot only differs in ways nobody can see, the test
  passes in amber and a person approves it.
- **No server.** Baselines live in your repository, every run writes an HTML report, and the review UI is a command:
  `npx eyeshine ui`.
- **Reviews where you work.** A pull-request comment with the baseline, the new capture and the differences side by side,
  a box for each decision and its own status.
- **Any model, or none.** OpenAI-compatible endpoints (OpenAI, Ollama, llama.cpp, vLLM, OpenRouter…), Anthropic, Gemini
  and GitHub Copilot, also with its free plan. A model on your own computer is enough: its answers are recorded, and CI
  needs neither a model nor a key.

## Install

```sh
npm install --save-dev eyeshine
```

Node.js 22.12 or newer, and Playwright Test 1.50+ or Cypress 13+ (whichever you use).

## Playwright

```ts
// playwright.config.ts
import { defineConfig } from "@playwright/test";

export default defineConfig({
  reporter: [["list"], ["eyeshine/playwright/reporter"]],
});
```

```ts
// e2e/checkout.spec.ts
import { expect, test } from "eyeshine/playwright";

test("checkout", async ({ page }) => {
  await page.goto("/checkout");
  await expect(page).toMatchVisual("summary", {
    fullPage: true,
    ignore: ["[data-testid=clock]"],
    regions: [
      { type: "ai", selector: ".promo", prompt: "The text may change but must be a discount in euros." },
      { type: "displacement", selector: ".fab", maxShift: 20 },
    ],
  });
  await expect(page.getByTestId("cart")).toMatchVisual("cart");
});
```

The name is optional: `toMatchVisual()` takes the one of the test, and numbers the next ones (`_2`, `_3`…). With Gherkin,
`Then a screenshot is compared` comes ready to import: [docs/names.md](docs/names.md).

The first run writes the baselines (commit them); later runs compare against them. Update them with
`npx playwright test --update-snapshots`. Captures hide Playwright locator highlights, which a debugger can leave on
the page. Baselines are environment-specific: headed runs can render differently from headless CI, so do not update
committed baselines from a headed run unless that rendering is intentional.

## Cypress

```ts
// cypress.config.ts
import { defineConfig } from "cypress";
import { eyeshinePlugin } from "eyeshine/cypress/plugin";

export default defineConfig({
  e2e: {
    setupNodeEvents(on, config) {
      eyeshinePlugin(on, config);
      return config;
    },
  },
});
```

```ts
// cypress/support/e2e.ts
import "eyeshine/cypress";
```

```ts
// cypress/e2e/home.cy.ts
it("home page", () => {
  cy.visit("/");
  cy.matchVisual("page", { fullPage: true, ignore: ["[data-testid=ad]"] });
  cy.get("[data-testid=cart]").matchVisual("cart");
});
```

Update baselines with `EYESHINE_UPDATE=all npx cypress run`. Check ids are the same as with Playwright, so both
runners can share expectations. Details: [docs/cypress.md](docs/cypress.md).

## Regions

| Type           | Use it for                                                         | Options                                             |
| -------------- | ------------------------------------------------------------------ | --------------------------------------------------- |
| `ignore`       | Content that never matters (ads, avatars)                          |                                                     |
| `tolerance`    | Areas allowed to differ a little                                   | `maxDiffRatio` (required)                           |
| `displacement` | Elements that may move (floating buttons, toasts)                  | `maxShift` (required), `maxDiffRatio` (default `0`) |
| `ai`           | Content that may change within a rule (clocks, prices, promotions) | `prompt` (required)                                 |

- Every region needs a `selector` or a `rect` (`x`, `y`, `width`, `height`) and accepts `name`, `padding` (CSS pixels added
  around it, default `0`) and `optional`.
- What a region ignores is no longer tested: check it with an ordinary assertion (that the clock is there and shows a
  time).
- `maxDiffRatio` is the share of the region's pixels that may differ, from `0` to `1`: `0.05` is 5%.
- `maxShift` is the distance in CSS pixels that the element may move in any direction, from `1` to `500`. The place it left
  and its box shadow are handled too: no `padding` is needed for them.

Rules go in the test (`regions`, `ignore`) or in a sidecar file `eyeshine/regions/<check-id>.json`, so they can be
edited without touching the test. A selector that matches no element of the page does not fail the check, but every
summary and report warns about it, because a misspelt selector protects nothing. Add `optional: true` to the region
when the element may legitimately be missing.

For what is on many pages, such as a clock in the header, write the rule once in the configuration, with `ignore` or
`regions`. It applies to every check that has the element, and a rule of a test for the same `selector` replaces it. These
rules need a `selector`. When a check differs and one of these rules matched nothing in any page, the summary says so.

## Configuration

`eyeshine.config.ts` (or `.mts`, `.js`, `.mjs`, `.json`) at the project root. Everything is optional; without an `ai`
block eyeshine is purely deterministic.

```ts
import { defineConfig } from "eyeshine";

export default defineConfig({
  baselinesDir: "eyeshine/baselines", // committed
  outputDir: ".eyeshine", // runs and reports (add it to .gitignore)
  comparison: { threshold: 0.1, maxDiffRatio: 0 },
  ignore: ["[data-testid=clock]"], // in every check
  regions: [{ type: "displacement", selector: ".chat", maxShift: 20 }], // in every check
  ai: {
    provider: {
      type: "openai-compatible",
      baseURL: "http://localhost:11434/v1", // Ollama, llama.cpp, vLLM, OpenAI…
      model: "qwen2.5vl:7b",
      apiKeyEnv: "OPENAI_API_KEY", // the NAME of the variable, never the key
      temperature: 0, // the default
    },
    rescue: "review", // "off" | "review" (passes in amber, a person approves) | "pass"
    explain: true, // explain every remaining difference
  },
});
```

**GitHub Copilot.** `provider: { type: "github-copilot", model: "auto" }` uses your Copilot plan, also the free one. Install
its SDK next to eyeshine: `npm install --save-dev @microsoft/copilot-sdk` (about 250 MB).

- With `auto`, Copilot chooses the model of each question; the reports say which one answered. The free plan only allows
  this. With a paid plan you can name a model.
- It signs in with the variable named in `apiKeyEnv`, if you set it; else with `COPILOT_GITHUB_TOKEN`, `GH_TOKEN` or
  `GITHUB_TOKEN`; else with your session of the `copilot` or `gh` command.
- On GitHub Actions: [docs/github.md](docs/github.md#github-copilot-on-github-actions).
- A model that cannot see images is refused, and so is its answer when Copilot chose it.
- In the individual plans, free or not, GitHub may train its models with what it receives, screenshots included, unless
  you [turn it off](https://docs.github.com/en/copilot/how-tos/manage-your-account/manage-policies).
- The SDK has no temperature setting, so the same question may get a slightly different answer. The verdict cache keeps
  the first one.

**Temperature.** eyeshine asks with temperature `0`, so that answers repeat as much as possible. Change it with
`temperature`, from `0` to `2`, in any provider except GitHub Copilot.

- `0` does not promise the same words every time: a model can explain the same decision in different ways. What makes a
  result repeat is the verdict cache on your machine and the recorded answers in CI.
- Many reasoning models only accept their own temperature. When one rejects the default, eyeshine asks again without it.
  If it rejects a value that you chose, you see its error.
- Google recommends `1` for Gemini 3, and from Gemini 3.6 Flash on its models ignore any value.

**Only a model on your computer.** Wrap the provider: `provider: { type: "replay", record: <provider> }`. Your model answers
on your computer, its answers are saved in `eyeshine/cassettes`, and CI repeats them. When CI has a question without an
answer, `npx eyeshine record --pr <number>` answers it on your computer: [docs/recorded-answers.md](docs/recorded-answers.md).

**What is sent to the model.** Only when a check differs from its baseline: crops of the changed areas or AI regions
and, to rescue a check, a reduced copy of the whole capture. `ignore` regions can appear in them; use `stabilize.hide`
for what must never be sent. Without an `ai` block, nothing leaves your machine. There is no telemetry.

**What the AI may do.** An AI region the model rejects fails the check (`ai-rejected`): the author's rule always wins.
A whole-image rescue only accepts differences a person cannot see, and with `rescue: "review"` it needs a person's
approval. A failed or unsure AI call keeps the deterministic result. [docs/ai-eval.md](docs/ai-eval.md) shows how to
measure a model on your own screenshots with `eyeshine eval`.

## Reviewing

| Where        | How                                                                                                              |
| ------------ | ---------------------------------------------------------------------------------------------------------------- |
| Terminal     | `npx eyeshine update <check-id>`, `approve --all-pending --by <you>`, `reject <check-id>`                        |
| Browser      | `npx eyeshine ui`: runs, side-by-side / slider / overlay / diff views and the three decisions                    |
| Pull request | Comment with images, a box per decision, `/eyeshine approve` — [docs/github.md](docs/github.md)                  |
| AI assistant | `npx eyeshine mcp`: read-only MCP server (runs, checks, images, region suggestions) — [docs/mcp.md](docs/mcp.md) |

A person chooses between three decisions: **update** (the change stays: the capture becomes the baseline), **approve**
(only this time: the baseline does not change) and **reject** (it is a bug).

Decisions are bound to the differences they were made on: any other change needs a new review, but what is ignored (a
clock, an ad) does not. Only people decide, never the AI. More in [docs/review.md](docs/review.md).

## GitHub Actions

```yaml
- run: npx playwright test
- if: ${{ !cancelled() }}
  uses: eyeshine-dev/eyeshine@v1
```

Plus a small `issue_comment` workflow for the review boxes and commands: [docs/github.md](docs/github.md).

<p align="center">
  <img src="website/src/assets/shots/pr-pending.png" alt="The comment in a pull request: what the AI says, the three pictures, and a box for each decision" width="720">
</p>

## Commands

```text
eyeshine compare <baseline.png> <actual.png>   compare two PNG files
eyeshine report [--single-file <file.html>]    HTML report of a run; as one file, with its images inside
eyeshine approve | reject | update             review decisions
eyeshine ui                                    review UI
eyeshine record [--pr <number>]                your model answers what CI could not ask
eyeshine eval <dataset.json>                   score a vision model on labelled pairs
eyeshine mcp                                   MCP server for AI assistants
eyeshine github [review]                       GitHub Actions integration
```

`npx eyeshine --help` lists every option.

**The report.** Every run writes one, in `.eyeshine/runs/<id>/report.html`. Checks that need attention come first, and
the index leads to each one. To find a test among many, press `/` and write part of its title, its file, its project or
its id, in any order and without accents; Enter goes to the first result.

## Demo

[`apps/demo`](apps/demo) is a small café site with one scenario per feature and ten broken variants (price change,
missing item, layout shift…). Its Playwright and Cypress suites run the same Gherkin features from `e2e/features`;
runner-specific steps live in `e2e/playwright` and `e2e/cypress`, with shared rules in `e2e/rules.json`. The
[feature matrix](docs/feature-matrix.md) maps them to tests, and [VERIFICATION.md](VERIFICATION.md) is the manual
checklist generated from it.

## Project

- [DECISIONS.md](DECISIONS.md): design decisions and their reasons
- [CONTRIBUTING.md](CONTRIBUTING.md): how to set it up and send changes; [AGENTS.md](AGENTS.md) has the conventions
- [SECURITY.md](SECURITY.md): how to report a vulnerability in private
- [docs/benchmarks.md](docs/benchmarks.md): engine benchmarks and results

## License

[MIT](LICENSE)
