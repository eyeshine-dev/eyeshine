# Changelog

All notable changes to `eyeshine` are listed here. The project follows [Semantic Versioning](https://semver.org);
design decisions and their reasons are in [DECISIONS.md](DECISIONS.md).

## 1.1.0 — 2026-12-30

A model on your own computer is now enough for pull requests too:
[Recorded answers](https://eyeshine-dev.github.io/eyeshine/reference/recorded-answers/).

- **New command `eyeshine record --pr <number>`:** it brings the questions that CI could not ask, your model answers them on
  your computer, and you commit the answers. It does not matter that you use macOS or Windows and CI uses Linux. It uses
  your session of `gh`; without it, or on another CI, `--from` reads the downloaded results.
- A check without a recorded answer saves its question in the run. The terminal, the job summary and the pull-request
  comment say how to answer it, and the action uploads the questions.
- **Changed:** without `mode`, the `replay` provider records on your computer and only replays on CI. Before, it never
  recorded. Set `mode: "replay"` to keep that.
- `cassetteDir` is optional: `eyeshine/cassettes`.
- Reports name the model that gave a recorded answer, instead of `replay`.
- **Fixed:** the verdict cache hid that an answer had not been recorded, so the test passed locally and failed on CI, and the
  mode `record` did not ask again.
- **Fixed:** an answer that eyeshine cannot read is no longer recorded.
- **Fixed:** `eyeshine update` and the review UI can accept a capture that has no baseline yet. They stopped with "it has no
  comparison evidence"; the box in the pull request did work.
- The tutorial explains how to use a local model in pull requests, step by step.

## 1.0.0 — 2026-12-29

First release. `1.0.0-rc.0`, published on the same day to try the whole tutorial from npm, does the same.

### Comparison

- Perceptual pixel comparison (pixelmatch) with anti-aliasing detection, per-check `threshold` and `maxDiffRatio`, and
  clustered difference areas.
- Page, full-page and element captures; size changes are reported as such.
- Region rules in CSS pixels, by selector or rectangle, inline or in a sidecar file: `ignore`, `tolerance`,
  `displacement` (elements that may move) and `ai` (natural-language rules for dynamic content). A displacement region
  only needs `maxShift`: the place that the element left and its box shadow are handled too.
- Baselines in the repository, one directory per environment fingerprint (browser, viewport, scale, platform); no
  silent fallback across environments.
- A region selector that matches no element is reported as a warning in every summary and report (`optional: true` on
  the region when the element may be missing).
- `ignore` and `regions` in the configuration apply to every check that has the element; a rule of a test for the same
  selector replaces them.
- A check that cannot run (capture error, invalid regions file, unreadable baseline) is recorded with status `error`,
  so a run with a broken check is never summarised as "all passed".

### Runners

- Playwright: `expect(page).toMatchVisual(name, options)` and a reporter. Captures hide `locator.highlight()` overlays,
  which a debugger can leave on the page.
- Cypress: `cy.matchVisual()` with a plugin; captures match Playwright's layout, so both runners share check ids and
  expectations.
- Names are optional: a check without one takes the titles of its test, and the next ones are numbered (`_2`, `_3`…). Two
  tests with the same id stop with an error instead of sharing a baseline.
- Each Playwright project (browser, device) keeps its own result in a run.
- Gherkin: `playwright-bdd` and Cypress Cucumber suites get the same check ids as plain specs (`home.feature` → `home`).
  `Scenario Outline` ids differ between the two runners. The step `a screenshot is compared` comes ready to import, from
  `eyeshine/playwright/steps` and `eyeshine/cypress/steps`.
- CLI: `compare`, `report`, `approve`, `reject`, `update`, `ui`, `eval`, `mcp` and `github`.

### AI

- Providers: OpenAI-compatible endpoints (OpenAI, Ollama, llama.cpp, vLLM, OpenRouter…), Anthropic, Gemini and GitHub
  Copilot, also with its free plan (with the optional package `@microsoft/copilot-sdk`); keys are read from the variable named in the
  configuration, never stored.
- `temperature` of the model, `0` by default. When a model rejects the default, the request is sent again without it.
- AI regions judge changes against the author's rule; a rejected rule fails the check.
- Conservative whole-image rescue for differences a person cannot see (`rescue: "review"` passes in amber until a
  person approves); failed or unsure answers keep the deterministic result.
- Explanations of the remaining differences; verdict cache.
- Recorded answers ("cassettes") replay in CI without a model or a key.
- `eyeshine eval`: measure a model on labelled screenshot pairs.

### Reviewing

- Every run writes a JSON manifest and an HTML report, with an index of the checks and a search.
- Decisions (approve, reject, update) are bound to the evidence: any other difference needs a new review, and
  what a region handles, such as an ignored clock, does not. Only people
  decide, and the AI is not asked again about differences that a person reviewed. A rejected AI rescue counts as failing in summaries, headlines and exit codes.
- `eyeshine ui`: local review UI (inbox, side-by-side, slider, overlay and diff views, keyboard shortcuts), only
  reachable from the machine, token-protected; `--from <dir|zip>` reviews a CI artifact.
- Region editor in the UI: draw ignore, tolerance, displacement and AI regions on the capture, see which changed
  areas they cover, and save them to the sidecar file. For AI regions, **Try this rule** asks the configured model
  with the request the runner would send (same crop, prompt, model and cache), so the answer is the one the next run
  gets.
- `eyeshine mcp`: read-only MCP server for AI assistants (runs, checks, images, region suggestions).
- GitHub: job summary, a pull-request comment per run with other results, with what changed since the previous one, the AI
  explanations and the baseline / actual / diff images,
  an `eyeshine/review` commit status, and a box per decision (approve and make it the new baseline, approve only this
  time, reject) or the `/eyeshine update|approve|reject|undo` commands. Every decision can be changed, and a new baseline taken back. The comment links the HTML report, which opens in the
  browser. A composite action (`action.yml`). Pull requests from
  forks, where the token is read-only, get the job summary only; the step fails if changes await review.

### Project

- Demo application with one scenario per feature, ten broken variants with expected outcomes for both runners, and a
  manual verification checklist generated from the feature matrix.
- Tested on Linux, Windows and macOS with Node 22.12 and 24; the full matrix (both runners, Chromium, Chrome, Firefox,
  WebKit and Electron) and the engine benchmarks ([docs/benchmarks.md](docs/benchmarks.md)) run on demand.
- MIT license.
