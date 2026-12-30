# Manual verification

<!-- Generated from docs/feature-matrix.md by `pnpm verification`. Do not edit by hand. -->

Check every item on a fresh clone before a release. Automated coverage is listed for context; the boxes are the manual checks.

## Setup

1. `pnpm install` and `pnpm build` at the repository root.
2. `cd apps/demo`.
3. Playwright: `pnpm exec playwright install chromium`. Cypress: `pnpm exec cypress install` (needs Google Chrome).
4. AI answers are replayed from `eyeshine/cassettes`: no model or API key is needed.

## Checklist (40 features)

### 1. Page capture (viewport)

- Scenario: Menu page
- Playwright: `menu.feature` › menu page
- Cypress: same `*.feature`
- [ ] `pnpm e2e`, check `menu--menu--menu-page--page` passes

### 2. Full-page capture

- Scenario: Home page, 912 px tall
- Playwright: `home.feature` › whole page
- Cypress: same `*.feature`
- [ ] Open the home baseline: the footer is included

### 3. Element capture

- Scenario: Milo's card, header, booking form, confirmation
- Playwright: `home.feature`, `menu.feature`, `book.feature`
- Cypress: same `*.feature`
- [ ] Baselines are cropped to the element

### 4. Ignore region (selector)

- Scenario: Clock on the menu page, ignored in `eyeshine.config.ts`
- Playwright: `menu.feature` › menu page
- Cypress: same `*.feature`
- [ ] Change the clock: the check still passes

### 5. Tolerance region

- Scenario: Clock in the header (`maxDiffRatio` 0.6)
- Playwright: `menu.feature` › header
- Cypress: same `*.feature`
- [ ] Report shows the clock region with its diff ratio

### 6. Displacement region (`maxShift`, maxDiffRatio)

- Scenario: Floating booking button
- Playwright: `fab-shift` passes, `fab-far` → `ai-rejected`
- Cypress: same `*.feature`
- [ ] `pnpm e2e:regressions fab-shift fab-far`

### 7. AI region accepts a valid change

- Scenario: Clock (09:30:00 → 17:45:12), promotion, booking date
- Playwright: normal run: `passed`
- Cypress: same `*.feature`
- [ ] Report shows the AI verdicts with explanations

### 8. AI region rejects a broken rule

- Scenario: Promotion replaced by a closure notice
- Playwright: `promo-wrong` → `ai-rejected`
- Cypress: same `*.feature`
- [ ] `pnpm e2e:regressions promo-wrong`

### 9. AI rescue (policy `review`)

- Scenario: Title letter-spacing 0.01 px (anti-aliasing only)
- Playwright: `render-noise` → `ai-rescued`, pending review
- Cypress: same `*.feature`
- [ ] Summary shows "pending review"; `eyeshine approve` (`docs/review.md`)

### 10. AI rescue refuses real changes

- Scenario: Price, missing item, broken image, colour, layout, font size
- Playwright: `price-change`, `missing-item`, `broken-image`, `color-change`, `layout-shift`, `font-size` → `ai-rejected`
- Cypress: same `*.feature`
- [ ] Messages name the concrete change

### 11. Size change detection

- Scenario: Font size grows (page height changes)
- Playwright: `font-size` → `ai-rejected`
- Cypress: same `*.feature`
- [ ] Message says "screenshot size changed from … to …"

### 12. Deterministic AI in CI (replay)

- Scenario: All AI scenarios
- Playwright: runs without a model or key
- Cypress: same `*.feature`
- [ ] `env -u <KEY> pnpm e2e` passes

### 13. Recording cassettes

- Scenario: All AI scenarios
- Playwright: `EYESHINE_AI_REPLAY=auto` + `DEMO_LLM_*`
- Cypress: —
- [ ] New cassettes appear in `eyeshine/cassettes`

### 14. Answering what CI could not ask (`eyeshine record`)

- Scenario: Any AI scenario without its recorded answer
- Playwright: `cli/record.test.ts`, `cli/pull-request.test.ts`; the tutorial, page 6 (`website/scripts/tutorial.mjs`)
- Cypress: same
- [ ] In `apps/demo`, move a file out of `eyeshine/cassettes` and run `pnpm e2e`: the check fails and the summary says that 1 question has no recorded answer. `DEMO_LLM_*` set, `eyeshine record`: the file is back. In a pull request with a new offer, run the command of the comment (`eyeshine record --pr <number>`) on another computer and commit: the tests pass

### 15. Baseline update (`--update-snapshots`)

- Scenario: All checks
- Playwright: `pnpm e2e:baselines`
- Cypress: same `*.feature`
- [ ] Baselines rewritten, run summary "passed"

### 16. Run manifest, summary, latest pointer

- Scenario: Every run
- Playwright: reporter output
- Cypress: same `*.feature`
- [ ] `.eyeshine/latest.json` points at the run

### 17. HTML report, also as one file

- Scenario: Every run
- Playwright: `report/html.test.ts`, `cli/main.test.ts`
- Cypress: —
- [ ] Open `.eyeshine/runs/<id>/report.html`: statuses, diffs, AI verdicts. `eyeshine report --single-file r.html`, move `r.html` to another folder and open it: the images are there. In a pull request, "Open the full report" shows it in the browser

### 18. Index and search of the report

- Scenario: Every run with several checks
- Playwright: `report/navigation.test.ts`; `scripts/report-check.mjs` in three browsers
- Cypress: —
- [ ] Open a report: a link of the index goes to its check; `/`, a part of a title and Enter go to the first result

### 19. CLI compare

- Scenario: Two PNG files
- Playwright: unit tests
- Cypress: —
- [ ] `eyeshine compare a.png b.png --diff d.png`

### 20. Approve / reject / update (CLI)

- Scenario: `render-noise` rescue
- Playwright: `cli/main.test.ts`, `ai/reviewer.test.ts`
- Cypress: —
- [ ] `eyeshine approve --all-pending`, re-run: 0 pending

### 21. Review UI (`eyeshine ui`)

- Scenario: `render-noise` and `price-change` runs
- Playwright: `ui/*.test.ts` (server security, views, state)
- Cypress: —
- [ ] `eyeshine ui`: inbox → check → slider → approve; run shows 0 pending

### 22. Region editor (`eyeshine ui`)

- Scenario: `price-change` run
- Playwright: `ui/app/regions-*.test.ts`, `ui/regions-api.test.ts` (pure views, state, geometry; API security)
- Cypress: —
- [ ] `eyeshine ui` → a failed check → Edit regions → draw an Ignore region over the changed area (it turns green) → Save → the regions file appears; re-run the tests and the check passes

### 23. Prompt playground (`eyeshine ui`)

- Scenario: `price-change` run
- Playwright: `ai/try-rule.test.ts`, `ui/app/regions-try.test.ts`, `ui/server.test.ts` (same request as the runner, verdict cache, one try at a time)
- Cypress: —
- [ ] with an `ai` provider configured: `eyeshine ui` → a failed check → Edit regions → draw an AI rule over the change → write a strict rule → Try this rule (Rejected) → write a permissive rule → Try (Accepted) → Save → re-run: the check passes with the same verdict

### 24. Review a CI artifact (`eyeshine ui --from`)

- Scenario: Any run, zipped like a downloaded artifact
- Playwright: `core/zip.test.ts`, `ui/from.test.ts`
- Cypress: same run format
- [ ] Zip `.eyeshine/runs/<id>` into a folder, `eyeshine ui --from <zip>`: the run is listed; accept a capture → baseline written in the checkout; stop → temp dir removed

### 25. MCP server (`eyeshine mcp`)

- Scenario: `render-noise` run
- Playwright: `mcp/*.test.ts` (JSON-RPC, tools, stdio session)
- Cypress: —
- [ ] stdio session: initialize → tools/list → get_run → get_check_images → suggest_regions

### 26. PR review (`eyeshine github`, `github review`, action)

- Scenario: AI-rescued runs
- Playwright: `github/*.test.ts` (flow test: approve, reject, readers, self-approval, forged comment, re-run, untested commit)
- Cypress: —
- [ ] Open a PR with an AI-rescued check (`docs/github.md` workflows): the comment shows the AI explanations and the baseline/actual/diff images; tick "Approve only this time" → `eyeshine/review` green; tick "Reject" → the other is unticked, status red; untick → awaiting review

### 27. Baseline update from the PR (`/eyeshine update`, box)

- Scenario: Any failed or rescued check in a PR
- Playwright: `github/updatable.test.ts`, `github/git.test.ts`, flow test (commit, pending status, dispatch; refusals)
- Cypress: same
- [ ] In a PR (`docs/github.md` workflows): tick "Approve and make it the new baseline" → a commit `eyeshine: accept 1 new baseline(s)` on the branch, the box shows its sha, the visual workflow runs on it and `eyeshine/review` turns green

### 28. Broken checks are reported (`error`)

- Scenario: Any check
- Playwright: `core/check.test.ts`, `playwright/matcher-record.test.ts`
- Cypress: `cypress/plugin.test.ts`
- [ ] Add one byte at the start of a baseline PNG, `pnpm e2e`: the summary counts 1 error and `eyeshine github` says "❌ 1 failing"; restore it with `git checkout`

### 29. Rejected rescue counts as failing

- Scenario: `render-noise` rescue
- Playwright: `core/summary.test.ts`, `github/comment.test.ts`
- Cypress: —
- [ ] `eyeshine reject --all-pending`, then `eyeshine github`: "❌ 1 failing … (1 rejected)"

### 30. Warning for selectors that match nothing

- Scenario: Any check with a region
- Playwright: `core/regions.test.ts`, `playwright/matcher-record.test.ts`
- Cypress: `cypress/plugin.test.ts`
- [ ] Misspell the `headerClock` selector in `e2e/rules.json`, `pnpm e2e`: the summary shows a ⚠ line

### 31. Regions of the project (`ignore`, `regions`)

- Scenario: Clock, date and booking button, in `eyeshine.config.ts`
- Playwright: `menu.feature`, `visit.feature`; `core/check.test.ts`
- Cypress: same `*.feature`
- [ ] Misspell `[data-testid=clock]` in the configuration, `pnpm e2e`: checks fail and the summary says that this selector matched nothing

### 32. Automatic names and ready-made Gherkin step

- Scenario: From the menu to a table
- Playwright: `visit.feature`; `core/naming.test.ts`
- Cypress: same `*.feature`
- [ ] `pnpm e2e visit`: checks `visit--visit--from-the-menu-to-a-table` and the same with `_2`

### 33. One result per project (browser, size)

- Scenario: Any check, with two `projects` in the Playwright config
- Playwright: `core/check.test.ts`, `core/run-store.test.ts`
- Cypress: —
- [ ] Add a project with another viewport and break one of the two: the summary counts both, and the failed one has its name after a dot

### 34. Two checks with the same id

- Scenario: Two tests whose titles only differ in symbols
- Playwright: `core/check.test.ts`, `core/run-store.test.ts`
- Cypress: `cypress/plugin.test.ts`
- [ ] Rename two scenarios of a feature to `total (€)` and `total ($)`, both with the ready-made step: the second one fails and names both

### 35. Temperature of the model

- Scenario: —
- Playwright: `ai/providers/*.test.ts`, `ai/model.test.ts`
- Cypress: —
- [ ] Set `temperature: 3` in the provider: the configuration is refused. With `github-copilot`, any value is

### 36. Pull requests from forks (read-only token)

- Scenario: A PR from a fork
- Playwright: `cli/main.test.ts`, `github/event.test.ts`
- Cypress: —
- [ ] Open a PR from a fork (`docs/github.md`): results in the job summary, no comment; the step fails only when an AI-rescued check awaits review

### 37. GitHub Copilot as the model, also with the free plan

- Scenario: `price-change`, `render-noise`
- Playwright: `ai/providers/github-copilot.test.ts`, `ai/model.test.ts`
- Cypress: same
- [ ] Sign in with `gh`, install the runtime as `.github/workflows/visual.yml` does and run `DEMO_AI=copilot DEMO_VARIANT=price-change pnpm e2e`: the menu is `ai-rejected` and the verdicts name `github-copilot` and the model that answered

### 38. eyeshine on this repository's pull requests

- Scenario: The demo's suite
- Playwright: `.github/workflows/visual.yml`, `visual-review.yml`
- Cypress: —
- [ ] Open a pull request that touches the library or the demo: the bot comments the results; with the secret `COPILOT_GITHUB_TOKEN`, the verdicts come from Copilot

### 39. One pull-request comment per run; decisions that hold

- Scenario: Two runs of a pull request
- Playwright: `github/flow.test.ts`, `ai/reviewer.test.ts`
- Cypress: —
- [ ] In a pull request, decide on a rescued check and push another visual change: a new comment says what changed, the earlier one keeps your decision without boxes, and the decided check keeps it

### 40. Taking a decision back

- Scenario: A pull request with an accepted baseline
- Playwright: `github/flow.test.ts` (changing one's mind)
- Cypress: —
- [ ] In a pull request, accept a new baseline and untick it: a commit restores the previous one. Accept it again, wait for the tests and untick it in the list of the new comment
