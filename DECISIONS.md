# Decisions

Autonomous decisions taken while building eyeshine, with the reasoning, so they can be reviewed and reversed.
Format: `D-NNN — title`, then context → decision → consequences.

## D-001 — One published package, monorepo around it

Users install one thing (`npm i -D eyeshine`) and import adapters by subpath (`eyeshine/playwright`,
`eyeshine/cypress`). The review UI (`packages/ui`) and the demo (`apps/demo`) live in the same monorepo; the UI build is
bundled into the published package. Peer dependencies on Playwright/Cypress are optional.

## D-002 — Tooling

Node ≥ 22.12, pnpm 12 workspaces, TypeScript 7 (`moduleResolution: bundler`, bundled with tsdown so imports need no
file extensions), Biome for lint+format, Vitest for tests, zod 4 for every external contract. All are current stable
releases as of December 2026.

## D-003 — Perceptual diff via pixelmatch, everything else our own

pixelmatch (ISC) gives a YIQ perceptual distance and anti-aliasing detection — solved problems that do not need
re-implementing. eyeshine's own engine builds on its per-pixel classification: region rules, displacement search,
change clusters. No block-average comparison.

## D-004 — Region coordinates in CSS pixels

User-authored rects are CSS pixels of the page; the runtime multiplies by the device pixel ratio (covering every touched
pixel) before calling the engine. A region targets either a selector (resolved at capture time, every match becomes a
rect) or a fixed rect — never both.

## D-005 — Comparison defaults

`threshold 0.1`, `maxDiffRatio 0`, `includeAA false`, `clusterMergeDistance 8`. Strict by default, like Playwright;
anti-aliasing noise is absorbed by the perceptual diff instead of by global tolerance.

## D-006 — Missing baselines

Locally the capture becomes the baseline (`new`, the test does not fail). On CI the check fails. Overridable with
`missingBaseline`.

## D-007 — No silent cross-environment fallback

Baselines are separated by fingerprint `browser-WxH@DPRx-platform` (no OS version). Using a baseline from another
fingerprint is opt-in (`fallback: "any-fingerprint"`) and always reported as `baseline.source = "fallback"`.

## D-008 — AI policy

Default `rescue: "review"` and `minConfidence: 0.7`. A failing model call never changes a result. Explanations never
change a result. AI regions and rescues are recorded as verdicts with provider, model and cache key.

## D-009 — Secrets

Configs reference API keys by environment-variable name (`apiKeyEnv`), never by value, because configs are committed.

## D-010 — The run manifest is the only contract

Runners write one JSON per check while running (safe with parallel workers) and a finaliser merges them into
`manifest.json`. Reports, the UI, the GitHub Action and the MCP server only read manifests.

## D-011 — Language

Code, docs and the repository are in English (open-source audience). The final review guide for the maintainer is
written in Spanish.

## D-012 — Copyright line

`Copyright (c) 2026 Raúl García de Marina and eyeshine contributors` in the MIT license. Easy to change before the
first publication.

## D-013 — Lean CI while the repository is private

Private repositories on a free organisation have a limited Actions budget. Every push runs lint, typecheck and unit
tests; browser e2e suites run locally and at milestone ends.

## D-014 — Demo theme

`apps/demo` is "Whisker Café", a small cat-café website. It is original (not derived from any previous project) and
offers natural scenarios: clocks and reservation dates (dynamic content), promotions (AI rules), a floating booking
button (displacement), product cards (element captures).

## D-015 — AI in CI

GitHub-hosted runners cannot reach a local model. CI uses a `replay` provider that serves recorded responses
("cassettes"); real-model runs and `eyeshine eval` run locally.

## D-016 — Cypress binary is installed on demand

pnpm 12 fails an install when a dependency's build script has not been approved. `cypress` (an optional peer, present
in the lockfile) has a postinstall that downloads a ~500 MB binary that unit tests, lint and typecheck never need.
`pnpm-workspace.yaml` denies that build (`allowBuilds: { cypress: false }`); the Cypress e2e suites run
`pnpm exec cypress install` first. This keeps CI fast and the install deterministic.

## D-017 — Recording AI cassettes from the configuration

The `replay` provider takes `mode` (`replay` | `record` | `auto`, default `replay`) and an optional `record` provider
(any live provider; nesting `replay` is rejected by the schema). `EYESHINE_AI_REPLAY` overrides the mode, so the same
config replays in CI and records locally (`EYESHINE_AI_REPLAY=auto pnpm test`). The live provider is only built when
the mode can record, so replaying never needs API keys. A missing cassette is an AI error: the check keeps its
deterministic result.

## D-018 — How AI verdicts change a check

- **AI regions** are an explicit opt-in of the test author. A region passes when the model says `equivalent` with
  confidence ≥ `minConfidence`. When the model says the rule is broken, the check is `ai-rejected` and is **never
  rescued**: the author's rule for that area wins over a whole-image opinion.
- An unsure answer (equivalent, but below `minConfidence`) or a failed request never changes the deterministic outcome:
  the check is `failed` and the reason is recorded.
- **Rescue** runs only for deterministic failures and only under `rescue: review | pass`. The model sees up to 4
  changed areas at native resolution (baseline, actual, diff) plus a downscaled overview (only the overview for size
  changes). Accepted → `ai-rescued` (under `review` a human must approve; the runner passes unless
  `review.failOnPending`). Equivalent = false → `ai-rejected`.
- **Explanations** (up to 5 areas) run only when rescue is `off`, so a failing check costs at most one rescue call or a
  few explanation calls, never both.
- The reviewer is created once per worker and config root: the concurrency limit (`ai.maxConcurrency`) and the verdict
  cache (`<outputDir>/ai-cache`) are shared by every check of the worker.

## D-019 — The rescue is conservative; dynamic content belongs to AI regions

The first rescue prompt also accepted "dynamic data such as dates", which contradicted the system prompt ("changed
text and numbers are real changes"). With the local model the verdict on a changed date flipped between recordings.
The rescue now accepts only differences a person cannot see (anti-aliasing, sub-pixel text positioning, nearly identical
shadows and gradients). Content that legitimately changes (clocks, dates, promotions) is declared by the test author
with an AI region and a rule, which keeps the decision explicit, reviewable and stable. The demo follows this split:
AI regions for the clock, the promotion and the booking date; the `render-noise` variant exercises the rescue.

## D-020 — Review decisions are bound to evidence and kept in a local ledger

- `approve` / `reject` apply only to `ai-rescued` checks (a person confirms or overrules the AI); `update` applies to
  `ai-rescued`, `ai-rejected` and `failed` checks and writes the run's capture as the new baseline.
- A decision stores the check's `review.evidenceHash` (baseline + actual capture). It is recorded in
  `<outputDir>/reviews.json`; later runs attach it only to the same check with the **same evidence**. Any change to the
  screen or the baseline voids it. `update` decisions are never carried over (the baseline changed).
- A rejected rescue fails the test on later runs with the same evidence; an approved one passes without counting as
  pending. The test message names who decided and why.
- Decisions need a person's name (`--by`, `EYESHINE_REVIEWER` or `git user.name`). The AI reviewer never decides, and
  the MCP server (M4) will not expose decision tools.
- The ledger is local (git-ignored with the output directory). Pull-request approvals (M4) will carry decisions in the
  sticky comment metadata, applied with the same evidence rule.

## D-021 — Cypress captures match Playwright's layout

The Cypress adapter (`eyeshine/cypress` command + `eyeshine/cypress/plugin` node side) shares the core with
Playwright: same check ids (spec stem without the BDD `.feature` suffix + describe titles + test title + name),
same region rules, same run store, so the demo reuses one `regressions.json` for both runners. The demo shares
`e2e/features/*.feature` between `playwright-bdd` and Cypress Cucumber; runner-specific steps live in
`e2e/playwright/steps` and `e2e/cypress/steps`, and generated Playwright specs in `e2e/playwright/.features-gen` are
ignored. **Scenario Outline limitation:** Playwright BDD and Cypress generate different title paths for outlined
examples, so their check IDs do not match. The demo uses plain `Scenario` blocks; normalize the generated titles in
both adapters before relying on shared `regressions.json` entries for outlines. Captures differ in mechanics, not in
what they show:

- **Window size**: the headless window is 1280×720 by default and crops a 1280×800 viewport. The plugin sizes the
  window above the viewport and pins the device scale factor (`before:browser:launch`, opt-out `browserWindow: false`
  because Cypress keeps one handler per event).
- **Full page**: Cypress stitches scrolled screenshots, repeating `position: fixed` elements. They are pinned as
  absolute elements at their top-of-page position (anchored to the nearer horizontal edge), sticky ones return to the
  flow — the same picture as Playwright's full-page capture. Styles are restored afterwards.
- **Scrollbars** are hidden while measuring selectors: Cypress captures without them, and a visible scrollbar shifts
  centred content between measurement and capture (it misplaced AI regions by 7 px before the fix).
- **Chrome, not Electron**: Electron is deprecated as a Cypress test browser; the demo runs `--browser chrome`.
- Cypress 16 replaced `Cypress.env()` with `Cypress.expose()` for public values; the plugin reads `EYESHINE_UPDATE`
  from `expose`, `env`, then the process environment.
- Each runner/browser has its own baselines (the fingerprint names the browser), and its own cassettes (evidence bytes
  differ).

## D-022 — Review UI: a local, token-protected server with no dependencies

`eyeshine ui` serves a static app (one browser bundle, `dist/ui/app.js`) and a small JSON API with `node:http`; no
framework, no new dependency. Views are pure functions returning escaped HTML (`ui/app/render.ts`) over pure state
helpers (`ui/app/state.ts`), which keeps them unit-testable without a DOM library.

Because the server can rewrite baselines, it is locked down:

- binds to 127.0.0.1 only and rejects any `Host` other than `127.0.0.1:<port>` / `localhost:<port>` (DNS rebinding);
- access needs a 256-bit random token, printed once in the URL and exchanged for an `HttpOnly; SameSite=Strict`
  cookie (constant-time comparison); the URL is then cleaned;
- POST requests need the `x-eyeshine: 1` header (not sendable cross-site without a CORS preflight, which the server
  never grants) and a same-origin `Origin` when present; bodies are capped at 64 KB and validated with zod;
- files are served only as PNG from inside the run directories, through the path sandbox (`ui/sandbox.ts`): no
  traversal, no hidden files, no other types (manifests go through the validated API);
- strict CSP (`default-src 'none'`, scripts and styles from self only), `nosniff`, `no-referrer`, `no-store`.

Decisions go through `core/review-actions.ts`, the same code as the CLI, so both enforce D-020 identically.

## D-023 — MCP server: read-only, stdio, no SDK

`eyeshine mcp` implements the MCP subset it needs (JSON-RPC 2.0 over stdio, `initialize`, `tools/list`, `tools/call`,
`ping`) without the SDK, keeping the package free of new dependencies. It exposes five read-only tools; decision
tools are deliberately absent (D-020) and the server's instructions tell the model so.

Protocol versions: the server negotiates 2025-11-25 down to 2025-03-26, which current clients speak. The 2026-07-28
revision removes the `initialize` handshake in favour of per-request metadata and `server/discover`; requests without a
handshake are already served, but the server will only advertise 2026-07-28 once it is verified against a client that
uses it.

## D-024 — Pull-request reviews: state in the bot's sticky comment, a separate review status

The comment workflow (`issue_comment`) runs with a write token, also for fork pull requests, so it never checks out or
runs pull-request code. Everything it needs travels in the sticky comment written by the e2e job: the reviewable checks
with their evidence hashes, the commit they were tested on, and the decisions so far (base64url JSON in HTML comments,
schema-validated on read).

- **Only the bot's comment is trusted** (`user.login` = `github-actions[bot]` or `--bot-login`). Matching the marker
  alone would let anyone forge approvals by posting a look-alike comment.
- **Reviews never turn an untested commit green**: the comment job posts a status only when the tested commit is the
  pull request's current head; otherwise the next e2e run applies the decision (same evidence only).
- Decisions are evidence-bound (D-020): re-runs honour them while the screen is unchanged; a changed screen is
  awaiting review again. `update` from comments is deferred (it needs the run artifacts and a commit to the branch).
- Permission: write, maintain or admin; no bots; no self-approval unless `allow-self-approval`.
- Replies quote user text in code blocks with a fence longer than any backtick run inside it.
- Race: the e2e job re-reads the sticky comment right before rewriting it; the documented `concurrency` group on the
  review workflow serialises commands per pull request.

## D-025 — Reviewing in the pull request: images, review boxes, self-approval allowed

Requested by the project owner after the first real pull-request test.

- **Self-approval is allowed by default.** A single person must be able to finish the work; requiring a second person
  for the pull request is branch protection's job. Teams can opt out (`allow-self-approval: "false"`,
  `--disallow-self-approval`). Amends D-024.
- **Images in the comment.** GitHub has no API to attach images to comments, so baseline, actual and diff images are
  committed to a dedicated branch (`eyeshine-images`) through the Git data API — one commit per run, links pinned to
  the commit sha — and shown side by side. Without `contents: write` (forks) the comment simply has no images.
- **Review boxes instead of buttons.** Comments cannot hold buttons; task-list boxes can be ticked by people with
  write access, which edits the comment and triggers `issue_comment: edited`. Only the boxes are read from the edited
  body: the bot's previous text is restored first and decisions are recorded against it, so an edit cannot smuggle in
  decisions. Unauthorised or contradictory ticks are undone and answered. The boxes mirror the decision (the chosen
  one stays ticked; ticking the other switches it; unticking withdraws it, which needs the same rights as a
  rejection) — clearing them after each decision confused people.
- **Full AI explanations, as plain text.** The comment shows every verdict in full (the terminal message keeps one
  sentence), escaped so a page under test cannot make the model write links, images or mentions.

## D-026 — Baseline updates from the pull request

- **Decision:** `/eyeshine update <ids>` and an "Accept this capture as the new baseline" box (renamed in D-035) commit the captured
  image to the pull request branch as the new baseline. The e2e job writes an `updatable` block in the sticky comment
  (target path relative to the repository root, so monorepos work; the images-branch commit and path of the capture);
  the comment job reuses that blob (git trees API, no upload), commits on the tested head as a fast-forward and sets
  `eyeshine/review` pending on the new commit. GitHub creates `pull_request` (synchronize) runs for commits made with
  `GITHUB_TOKEN`, held for approval (always, see D-039); `dispatch-workflow` skips
  the approval step, and a `workflow_dispatch` run finds its pull request by branch.
- **Guards:** write permission (authors may update their own changes); the block is trusted only from the bot's
  comment and validated strictly (`.png` only, no `..`, nothing under `.github/` or `.git/`); refused for forks, for
  results of an older commit and for unknown ids; one kind of box per edit.
- **Why:** accepting an intended change is the most common review outcome; doing it from the pull request removes the
  local round trip, and committing the exact image the reviewer saw keeps the decision honest. Forks keep the local
  path (`eyeshine ui --from <artifact>`).

## D-027 — Region editor in the review UI

- **What:** `eyeshine ui` edits a check's regions file (`<regionsDir>/<checkId>.json`) on the run's capture: draw,
  move and resize regions, set their type and settings, save. The runners already load that file for the check, so the
  next run applies the regions; nothing else is generated.
- **Preview is geometric only.** The editor shows which changed areas of the run the edited regions cover, but does
  not re-run the comparison: the manifest does not hold the code rules' settings, so a "would pass" preview would be a
  guess. The real answer is the next run (verified: the `price-change` variant passed after an Ignore region drawn in
  the editor absorbed exactly its 66 changed pixels).
- **Only the regions file is edited.** Rules written in the test code stay in the code (shown dashed for context);
  the editor never rewrites test files.
- **Trust:** check ids come from run manifests, which may come from CI artifacts (`--from`), so the server accepts
  only a safe file-name segment that resolves inside the regions directory, for a check of a known run; bodies pass
  the runners' schema (at most 200 rules); same token, header and origin checks as review decisions. The browser
  validates with the same rules for immediate feedback, the server decides.
- **Why:** drawing a region on the screenshot that failed is faster and less error-prone than measuring pixels for a
  `rect` in code, and it keeps the regions next to the baselines, reviewable in pull requests.

## D-028 — Prompt playground: try an AI region's rule before saving it

- **What:** in the region editor, **Try this rule** asks the configured model about the selected AI region on the
  run's screenshots and shows the verdict (accepted, rejected, unsure, no change, error), its confidence and
  explanation, the provider, model and timing, and the exact request sent.
- **Same request as the runner.** The try uses the runner's functions in the same order (resolve the region, compare,
  diff image, crop evidence, region prompt, system prompt, judge) and the same verdict cache, so the answer is the one
  the next run gets for the same rule, label and evidence. Verified with the demo's `price-change` variant: a rule
  tried against the local model (recording a cassette) made the next run pass replay-only, with no model and no key —
  the runner's request hashed to the cassette the try had recorded. Two limits, documented: an unnamed region is
  labelled `#0` in the try but `#<index>` in the run (name AI regions to share the answer), and code regions that
  overlap the tried region can change the diff crop.
- **Cost and safety:** each try is a real model request on the user's key, started only by a click; the server runs
  one try at a time (HTTP 429 otherwise), validates the rule (an AI region with a rectangle and a non-empty rule), never
  writes the regions file, and returns provider errors by variable name only (never a key). Same token, header and
  origin checks as the other state-changing requests.
- **Why:** a rule is only as good as the model's reading of it; trying it on the failing screenshot turns writing AI
  rules from guesswork into a short feedback loop, before the rule reaches CI.

## D-029 — Full test matrix and benchmarks

- **Where and when:** `.github/workflows/matrix.yml`, started by hand (`workflow_dispatch`) and by release tags
  (`v*`), never on every push (D-013): macOS minutes count ten-fold on private repositories.
- **What it covers:**
  - unit tests and typecheck on Linux and Windows with Node 22.12 (the `engines` minimum) and 24, plus macOS with 24;
  - both runners' full regression suites (Playwright on Chromium, Cypress on Chrome) against the committed baselines,
    with the recorded AI answers;
  - the browsers without committed baselines — Playwright on Firefox and WebKit, Cypress on Electron and Firefox —
    through `apps/demo/scripts/browser-smoke.mjs`;
  - the engine benchmarks (`apps/demo/scripts/bench.mjs`), shown in the job summary and uploaded as an artifact.
- **Why a smoke test for the other browsers:** Firefox and WebKit render text slightly differently from one machine to
  another, so baselines recorded locally would fail on CI for reasons unrelated to the library. The smoke test captures
  baselines in the job, then requires two clean passes on them (stable captures: animations, caret, fonts and clock
  pinned) and the expected outcome of AI-free variants: `fab-shift` passes through its displacement region; `fab-far`
  and `layout-shift` fail on exactly the checks `regressions.json` lists. No AI runs there (the baseline clock and
  promotion are kept), because recorded answers match one browser's crops only.
- **Benchmarks** use synthetic, seeded page-like images so numbers compare across machines and commits; they measure
  the comparison engine, which is the part of a check that does not depend on the browser.
- **macOS capacity:** since November 2026 GitHub's macOS arm64 runners are short of machines, and a job can be
  cancelled unstarted after ~15 minutes ("The job was not acquired by Runner of type hosted"). That is not a test
  failure: re-run only that job (`gh run rerun <run> --job <id>`). The matrix kept macOS to one job (Node 24) so this
  costs little; it ran green on the third attempt.
- **First results (2026-12-15):** 12/12 jobs green on the commit that fixed what the matrix found on Windows
  (manifest artifact paths written with backslashes, CRLF checkouts breaking the byte-compared JSON schemas, three
  tests that assumed POSIX paths).

## D-030 — A run is never reported greener than it is

- **Checks that could not run are recorded.** The adapters and `runCheck` write a check with status `error` before
  rethrowing (rules, capture, unreadable baseline). Before, the check was missing from the manifest and the summary
  could say "all 5 passed" next to a red job. The message is one line without machine paths; the runner still shows
  the complete error. In Cypress, a check that was prepared but never compared is recorded when the run ends, because
  the browser side can fail between both tasks.
- **A rejected rescue is a failure.** It keeps its status (`ai-rescued`: what the AI said) and the summary counts it
  in `rejected`. `failingCount` is the only definition of "failing"; headlines and exit codes use it.
- **A selector that matches nothing is a warning, not a failure.** Elements can be missing for good reasons, and a
  failure would make shared rule lists unusable. Only selectors without any element in the document warn: hidden or
  off-screen elements are not typos. `optional: true` on the region silences it.
- **Forks fail closed.** A pull request from a fork has a read-only token, so there is no comment and no
  `eyeshine/review` status. `eyeshine github` succeeds when there is nothing to review and fails (exit 1) when there
  is, because that status is what blocks an unreviewed merge. The exception is limited to HTTP 403 on fork events:
  the same answer on the repository's own pull requests is a misconfigured workflow and stays an error. Publishing
  fork results from a privileged `workflow_run` job was left out: it would have to trust a manifest written by the
  fork's code.

## D-031 — Website: a tutorial that is executed, a reference that is not copied

- **What:** `website/` (Astro Starlight) has a landing page, a six-page tutorial and a privacy page in English, Spanish
  and French, and the reference in English. It is a separate pnpm project, so contributors to the library do not install
  it and its newer Node.js minimum does not reach the package.
- **The tutorial is data.** Pages show the files, edits, commands and outputs of `website/tutorial`; CI follows the same
  steps from an empty directory, with the packed package and both runners, and fails when an output changes. Numbers are
  not compared: they depend on the fonts of the machine.
- **The AI answers are real but recorded** once with a local vision model; a stand-in server replays them in CI and in
  the screenshots, which are labelled as recorded.
- **The reference is generated** from `docs/` and `README.md`, in English only: three copies would drift.
- **Screenshots come from real runs.** Pull-request pictures are eyeshine's own comments, produced against a stand-in
  GitHub API and rendered by GitHub's Markdown API; the page says that the frame is ours.
- **No analytics, cookies or external resources**, checked at the end of every build.
- **Publishing:** GitHub Pages is not available for private repositories on the free plan, so the workflow deploys only
  from a public one. The tutorial job does not block a deployment: a new browser release must not prevent fixing a page.

## D-032 — Evidence is what changed, not the whole capture

Amends D-018 and D-020.

- **Problem:** the evidence hash covered every byte of the capture. With an ignored clock on the page, every run was new
  evidence: approvals never held, and every run asked the model again. The demo did not show it because its clock is
  frozen; writing the tutorial did.
- **Evidence** is now the baseline and the changed pixels (position and colour) that no region handled. A region that
  passes has its own rule and is checked again on every run, so its content is not part of a decision about the rest. Any
  other changed pixel is new evidence. With a size change regions are not applied, so the whole capture counts.
- **Cached and recorded answers** are found by what is judged (this hash for a rescue, the pixels of the area for a region
  or an explanation) and the prompt, not by the images, whose context can change without mattering. The model still
  receives the same images. The demo's recordings were moved to
  their new keys with their original answers; two were recorded again because D-033 changed the question.

## D-033 — A displacement region needs one number

- **Problem:** a selector is measured on the new capture, but the search started from the baseline at that place, so the
  gap that the element left was never covered and a button that moved less than `maxShift` failed. A `padding` as big as
  `maxShift` hid it, except near the edge of the window, and the editor showed both fields as if both had to be set.
- **Search:** the content is taken from where the element is now and looked for in the baseline. Only the two places are
  masked, so a change next to the element still fails, which a padding would hide. A rect given by a person may be the
  old place or the new one: both are tried.
- **Shadow:** the adapters measure `box-shadow`, and a displacement region includes it, because it moves with the
  element. The part of the shadow outside the window is not compared.
- **Padding** stays for every region, for what neither of these covers, under "More options" in the editor.
- The demo's booking button went from `padding: 24, maxDiffRatio: 0.15` to `maxDiffRatio: 0.05`, needed because it floats
  over content that shows through its shadow. With the stricter rule, the `font-size` variant also fails the region (the
  button grows), as it should.

## D-034 — GitHub Copilot through its official SDK

- **Why the SDK:** GitHub Models, the plain HTTP API, was retired on 2026-07-30, and the endpoint that editors use is not
  a public API. `@microsoft/copilot-sdk` 2.x is the supported way (`@github/copilot-sdk` 1.x is deprecated).
- **Optional peer dependency**, imported on first use: it brings a program of about 250 MB. In this repository only its
  types are installed (`ignoredOptionalDependencies`).
- **An agent used as a model:** mode "empty", no tools, our system prompt instead of Copilot's, a temporary working
  directory and session files in memory. The project and the user's settings do not reach the model, and nothing is
  written to `~/.copilot`.
- **One process per question**, stopped after the answer. Starting takes about 50 ms, questions share nothing and there
  is no lifecycle to manage in the runners. In-process hosting, the SDK's default, is not used: a crash there would end
  the test run.
- **Vision is checked before asking.** Copilot drops the images for a model that cannot see them, and an answer about
  images never seen could accept a regression. Models also limit the images per question, so the ones of an area are
  put side by side when they do not fit.
- **Verified** with the real SDK and program against a local model, in Playwright and Cypress; against GitHub's servers,
  see D-036.

## D-035 — Decisions say what happens to the baseline

- **Problem:** the comment offered "Approve", "Reject" and "Accept this capture as the new baseline". In other tools
  approving replaces the baseline, so people would tick "Approve" for a change that stays and be asked again in the next
  pull request, because that decision lives in the comment of the current one.
- **Three decisions, each named by its effect:** "Approve and make it the new baseline", "Approve only this time, keep the
  current baseline" and "Reject, it is a bug". The same words (`core/decision-labels.ts`) in the comment and in the
  review UI. The commands keep their names: `update`, `approve`, `reject`.
- **Not done:** making "Approve" always replace the baseline. A one-off difference would become the baseline, and the next
  normal run would be the one that fails.
- After a new baseline is committed, the comment says that it waits for the visual tests, instead of "awaiting review".

## D-036 — Copilot's free plan, and eyeshine on its own pull requests

- **`model: "auto"`:** the free plan does not let people choose a model, and its list of models is empty, so D-034 refused
  it. Now Copilot chooses. That makes the free plan enough for the tutorial and for CI.
- **What changes with "auto":** the model is only known when the question is on its way. All the images go in one, which
  every model accepts, and the answer is used only if Copilot confirms that the model sees images. That confirmation is
  in an event that the SDK does not document; without it, the list of models is consulted, and without that the answer
  is refused. Verdicts name the model that answered, because it can be a different one each time.
- **`visual.yml`** runs the demo's suite on pull requests and reports with this repository's action. It uses Copilot when
  the secret exists and the recorded answers otherwise (forks, or no secret). The matrix keeps the recorded answers: it
  must give the same result every time. (The free allowance is not the reason: it counts use, not questions, and more
  than a hundred questions took 1.4% of a month.)
- **`visual-review.yml`** builds eyeshine from the default branch, because the package is not on npm yet.
- **`working-directory`** in the action: its report command only worked for projects in the root of the repository.
- **Verified** with the free plan and the demo: the three AI regions accepted, `price-change` rejected and `render-noise`
  rescued, with two different models. On GitHub Actions, with a fine-grained token: the three regions accepted.

## D-037 — Every run has its report, and the comment opens it

- **Problem:** `report.html` was only written by `eyeshine report`, which nobody runs in CI, so the comment's "Open the full
  report" led to a ZIP without a report. And the tutorial offered that file to send it to somebody, but its images were
  separate files.
- **Every finalised run writes `report.html`**, next to its images. It takes no noticeable time, and any artifact made from
  the run has something to open.
- **`eyeshine report --single-file <file>`** puts the images inside, with a limit of 20 MB: the checks that need attention
  come first and the others say that their images are in the run.
- **The action uploads that file** with `archive: false` (upload-artifact v7), which GitHub opens in the browser, and links
  it. A failure there does not hide the comment nor the status.

## D-038 — One comment per run, and people's decisions hold

Amends D-024. Found by going through the whole flow on a real pull request (#8).

- **Problem:** every run rewrote the same comment. After a new baseline and its run, the previous results, a rejection and
  its boxes were gone, and only GitHub's edit history told what had happened.
- **A run with other results writes a new comment**, which lists what changed since the previous one. The previous comment
  keeps its results, images and decisions; its boxes become text and it links to the next one. "Other results" means
  another status or other differences in some check. With the same results the last comment is updated, or every push
  would add one.
- **Only the last comment holds state** (decisions, reviewable, updatable). A tick on an earlier one, which can only be an
  edit that was already on its way, is refused.
- **Sections are always open:** an approved check was folded, with its boxes inside, and it was missed.
- **Problem:** with the same evidence, the model rescued a check, a person rejected it, and in the next run the model said
  "changed": the decision disappeared. An approval would have been lost in the same way, and the check would fail.
- **`eyeshine github decisions`**, before the tests, copies the decisions of the pull request to the runner's ledger. With a
  decision on the same evidence the model is not asked again. AI regions are still judged in every run, because the
  evidence of a decision does not include them.
- **Not done:** "only this time" for checks that fail. The project owner's decision: a failure is fixed, or its capture
  becomes the baseline.

## D-039 — The tests of a new baseline start by themselves

- **Problem:** GitHub holds the workflow runs of commits made with `GITHUB_TOKEN` until a person approves them (always,
  since June 2026). The comment said "waiting for the visual tests", and nothing was running.
- `dispatch-workflow` is now part of the documented workflows, and of ours. Without it, the comment, the reply and the
  status ask for **Approve workflows to run**.
- After a new baseline is committed, the other captures are still valid, so more can be accepted without waiting.

## D-040 — Images for models that take only one

- **Problem:** Copilot's free plan got all the images in one, and the names of attachments never reach the model (asked
  for them, it answered "NONE"). It took the white background of the diff picture for the new page: 5 of 6 answers about
  the same invisible change said "the background changed from white to cream".
- **The diff pictures are left out** when the images do not fit (`optional` in the evidence), the others are separated by
  grey bands, and the prompt says what each image is.
- **Measured** with `gpt-6-luna` on the captures of a pull request: 13 of 13 invisible changes accepted (1 of 6 before),
  a new price rejected 2 of 2 and a darker text 4 of 4. A text moved by 4 px was noticed only half of the time, with and
  without the diff picture; a rescue still waits for a person.
- **AI regions**, with `mai-code-2-flash` and the clock of the demo: a clock that turned orange was rejected 13 of 16 times
  (4 of 16 before) and the normal one accepted 24 of 24, before and after. It is still a small model: twice in this work
  it saw another colour in a clock that had not changed. Enlarging small images made it worse, so they are sent as they
  are.

## D-041 — Every decision can be taken back

- **Problem:** an approval or a rejection could be changed by ticking another box or unticking it, but nothing said so. A new
  baseline could not be taken back: unticking its box did nothing, and once its test passed the check left the comment.
- **Undoing a baseline** is another commit with the previous picture (or without the file, when there was none), and the
  visual tests run again. Unticking the box does it, and so does ticking another box of the same check, which also records
  that decision.
- **The comment remembers the baselines accepted in the pull request** (check, both blobs, commit, person) and lists them
  with a ticked box in later comments, because their checks pass and are not in the results.
- **Refused when the file is not the accepted capture any more:** another commit changed it, and undoing would lose that
  change. The list drops those baselines.
- **A new baseline replaces an earlier approval or rejection** of the same differences, so that a single box is ticked.
- `/eyeshine undo <check-id>` does the same: it withdraws the decision on the current results or, without one, takes the
  baseline back. After merging, baselines change with Git.

## D-042 — The whole website in the three languages

- **Problem:** the reference was only in English, and the tutorial links to it often: a reader in Spanish or French
  changed language halfway.
- **The English reference still comes from `docs/` and `README.md`.** The translations are files of the website
  (`website/reference/<language>`), not of `docs/`, so the repository keeps a single original.
- **They cannot fall behind in silence:** each translation has a hash of its original, and the build stops when it
  changes. The cost is accepted: a change in the documentation needs its two translations in the same pull request.
- **Not done:** showing the English text with a notice when a translation is old. It is the problem this solves.
- **The tutorial no longer promises 15 minutes.** Nobody had measured it, and it sounded like a toy. Its six pages go
  "from kitten to tiger", with a rank each.

## D-043 — Names that nobody has to write

- **The name of a check was already optional**, but it was not documented, and it had three faults: titles in other
  alphabets were all "unnamed", titles that differ in symbols or folders shared a baseline in silence, and the second
  check without a name had the same id as one named "2".
- **Numbers start at the second check** (`_2`, `_3`): most tests have one, and its name stays clean. No slug has a `_`, so a
  number is never mistaken for a name.
- **Two tests with one id are an error**, not a longer id: the second one would depend on which ran first. The files of
  `current/claims` find them, also between processes. Without a runner hook that starts the run there is no check, because
  `current` then lives across executions.
- **The ready-made Gherkin step is only in English** and has no options. What it would need goes in the configuration or in
  the region editor, and three lines are enough for a step of your own.
- **Not solved:** a check inserted in the middle of a test moves the numbers of the next ones. The documentation recommends
  names for tests with several checks.
- **Breaking:** `--2` is now `_2`, and long or non-Latin titles have other ids. Nothing was published yet.

## D-044 — A result for each project

- **Problem:** with two browsers or sizes in a run, the results of a check had the same id and the last one replaced the
  others. The test of the phone failed, and the report said "1 passed".
- **The project is added to the id** (`home--title.mobile`) when the check ran in several. With only one it says nothing,
  so ids, comments and links stay as they were.
- **The baseline and the regions file keep the plain id:** the folder of the baseline already says the browser and the
  size. Decisions are found with or without the project, so adding a second one does not lose them.
- **Not solved:** two projects with the same browser and size, such as two users, share the baseline. The documentation
  says how to name them.

## D-045 — Regions for the whole project

- `ignore` and `regions` in the configuration apply to every check that has the element. With a step that has no options, a
  clock in the header would otherwise need a regions file per check.
- **A rule of a test replaces the one of the project** for the same selector, so one test can judge what the others ignore.
- **A page without the element gets no warning**, because that is normal here. A misspelt selector would then go unnoticed,
  so when a check differs, the run lists the rules that matched nothing in any compared check. Only then: running a
  single test would always warn, and new checks or errors, which were not compared, say nothing about the rules.
- **They need a selector:** a rectangle is a different place in each capture.

## D-046 — Temperature

- It was always `0`, and it could not be changed. It is now `temperature` in the provider, and the default stays.
- **Many models reject it:** Claude since Opus 4.7 and OpenAI's reasoning models only take their own. When one rejects the
  default, the request is sent again without it, and later ones go without it too. A value chosen by a person is never
  dropped in silence: they see the error.
- **`max_tokens` is left out in the same way** when OpenAI asks for `max_completion_tokens`, which also counts what the
  model thinks.
- **GitHub Copilot refuses the setting:** an error is better than a value that does nothing.
- **`0` is not a promise:** the local model answered one question four times with four different texts, although in the
  evaluation (19 cases, three times each) no decision changed. The cache and the recorded answers are what repeats, and
  the cache keeps a separate answer for each temperature.

## D-047 — Finding a check in the report

- **Problem:** the report was a list. With hundreds of checks, the only way to one was to scroll.
- **The index is made of links and the search is a script.** Published reports can be on servers that block scripts, such
  as Jenkins by default: there the index still works, and the search box, which the script shows, is not on the page.
- **It is the first script of the report**, and it has no data of the run. A policy in the page lets only that one run, so
  a text of the page under test that were not escaped could not become another.
- **The index is grouped by status, in the order of the report**, and with one check there is none.
- **Images have the size of the capture.** Without it, the ones that load on the way push the check that somebody is
  going to.
- **Ids are ordered by their numbers** (`_2` before `_10`), also in the review UI.
- `apps/demo/scripts/report-check.mjs` uses a report with 240 checks in Chromium, Firefox and WebKit. The full matrix runs
  it.

## D-048 — GitHub proposes a version and a person publishes it

- **No npm token is stored anywhere.** npm trusts one workflow of this repository, and that workflow can only leave a version
  waiting. A maintainer approves it with two-factor authentication.
- **Packing and sending are two jobs.** The dependencies of the project run in the first one, which has no permission to
  publish. The second one runs none of our code.
- **The registry is in the manifest** (`publishConfig`), so a computer that uses the registry of a company cannot publish
  there by mistake.
- **The first version goes from a computer,** because npm only accepts a trusted workflow for a package that exists. The
  release candidate is that version: it lets us follow the whole tutorial from npm before 1.0.

## D-049 — CI asks, and a person's computer answers

Amends D-015 and D-017.

- **Problem:** the tutorial recommends a local model, and GitHub cannot reach it. Recorded answers were the way out, but an
  answer is found by exact pixels, and macOS and Linux draw text differently: the same change asked for `24758c96…` on a Mac
  and `f465d3ef…` on Linux. Whoever recorded on a Mac or on Windows got a red CI and no way to fix it.
- **The run saves the whole question** (`questions/<key>.question.json`: the prompt and the pictures), and `eyeshine record`
  asks it on another computer. Comparing less strictly was the alternative: an answer for some pixels would then be given
  for others that nobody has judged.
- **The question carries its key, and it is computed again** before asking. A question of another version, or a changed one,
  is refused instead of saving an answer that no test will look for.
- **One trip:** when a region has no answer, the rescue that would come next is saved too, as if the region had passed.
- **Without `mode`, it records locally and only replays on CI,** like missing baselines (D-006). Before, copying the example
  failed on the first run. The demo sets `replay`, because its answers must not change by accident.
- **No verdict cache with this provider.** The cache answered first and hid that nothing had been recorded: green locally, red
  on CI, and `record` did not ask again although its description said so.
- **An answer that cannot be read is not recorded.** Small local models give some, and it would fail on every run.
- **The action uploads the questions as a ZIP,** because GitHub shows a single JSON file in the browser instead of
  downloading it. With an earlier eyeshine in the project, which has no `record`, it uploads nothing.
- **One command, `--pr`.** Downloading a file and passing its path was the part that confused people. The questions are
  looked up by the last commit and not in the comment, which pull requests from forks do not have.
- **A box in the pull request cannot do it:** somebody has to give the answer, and GitHub does not reach the model. The box
  for the new baseline is that person, so the tutorial explains it first. A runner of one's own could answer, but it has to
  be on, and GitHub advises against it in public repositories.
- **A GitHub token only goes to its own host.** The host comes from the remote of any clone, so for another one the tokens
  of github.com in the environment do not count.
