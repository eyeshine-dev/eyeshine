# Reviewing AI-rescued checks

With `ai.rescue: "review"`, a check that fails the pixel comparison but that the AI judges equivalent becomes
**`ai-rescued`**: the test passes (amber in the reports) and the run records a **pending review**.

```sh
eyeshine update <checkId...>               # the change stays: the capture becomes the baseline
eyeshine approve <checkId...>              # a one-off difference: keep the baseline
eyeshine approve --all-pending --reason "anti-aliasing only"
eyeshine reject <checkId...> --reason "the badge is cut"   # it is a bug: later runs fail
```

`approve` does not change the baseline, unlike in other tools. The approval is kept in `.eyeshine`, which is not in Git, so
CI and other people are asked again while the difference is there. When a change stays, use `update` and commit the new
picture.

- **Changing your mind:** decide again, with another command or button; the last decision counts. After `update`, the previous
  picture is in Git until you commit the new one: `git restore <baseline>`.
- Commands act on the latest run (`--run <id>` for another one) and rewrite its manifest and HTML report.
- The reviewer's name comes from `--by`, `EYESHINE_REVIEWER` or `git config user.name`.
- Decisions are bound to the evidence: the baseline and the changed pixels that no region handles. They are kept in
  `.eyeshine/reviews.json` and apply to later runs while those differences are the same. What changes inside a region that
  passes (an ignored clock, an offer that the AI accepts) does not void them; any other change asks for a new review. When
  the size of the capture changes, the evidence is the whole capture.
- A rejected rescue counts as failing in every summary, and makes the test fail on later runs with the same evidence.
- `update` works for `failed` and `ai-rejected` checks too.

## Checks that could not run

A check that breaks before it can be compared — the capture times out, the element does not exist, a regions file is
invalid, the baseline is not a readable image — is recorded with status **`error`** and the reason, and the run is red
everywhere: terminal, job summary, pull-request comment, report and review UI. There is nothing to approve or reject:
fix the cause and run again. A retry that succeeds replaces the error. A test that fails before it reaches its visual
check (for example, in `page.goto`) has no check to record: the test runner reports it.

## Review UI

```sh
eyeshine ui            # prints http://127.0.0.1:<port>/?token=… (add --open to launch the browser)
```

- Inbox of runs → checks that need attention (filters, search, `/` to focus it) → check detail.
- Four comparison views: side by side, slider, overlay (opacity) and diff (`1`–`4`).
- Region results, warnings (region selectors that match no element), AI verdicts and the review state of each check.
- **Approve and make it the new baseline** (`u`), **Approve only this time, keep the current baseline** (`a`) and
  **Reject, it is a bug** (`r`), with an optional reason; "Approve N pending only this time" for the whole run. `j` / `k` move to the next / previous check.
- From a check, **Edit regions** opens the region editor on the run's capture (next section); it can also try AI rules.
- Only this machine can reach the server; the URL token grants access for the browser session (DECISIONS.md D-022).

### Editing regions

From a check, **Edit regions** opens the editor on the run's capture (route `#/runs/<run>/checks/<check>/regions`).

- Pick a type in the toolbar — Ignore, Tolerance, Displacement, AI rule — and drag on the capture to draw a region.
  Drag a region to move it, drag its handles to resize it; arrow keys move the selected region by 1 px (Shift: 10 px);
  Delete or Backspace removes it.
- The side panel lists the regions in the order they are applied; the form edits the selected one: name, type and
  the type's settings (Maximum shift for displacement, Allowed difference for tolerance and displacement, Rule for the
  AI for AI regions). Padding is under **More options**. For a displacement region, a dashed box shows how far it may
  move. Rules written in the test code or in the configuration are not listed; the run's regions are drawn dashed for
  context.
- Changed areas of the run are outlined: red = not covered, amber = partly covered, green = covered by the edited
  regions. The line above the capture counts them. The preview is geometric only: the regions apply on the next run.
- **Suggest from changes** adds one AI region per changed area that is not covered yet; each needs its rule written
  before saving.
- **Save** writes `<regionsDir>/<checkId>.json` (default `eyeshine/regions/`), the same regions file the runners load
  for that check; commit it with the tests. Saving an empty list deletes the file. Save is disabled while a region has
  a problem (for example an AI region without a rule). **Revert** goes back to the last saved state; leaving the editor
  with unsaved changes asks first.

#### Trying an AI rule

For the selected AI region, **Try this rule** asks the configured model (the `ai` section of the config) about that
region of the run's screenshots, before saving. It is enabled once the region has a rule.

The answer shows the outcome — Accepted, Rejected, Unsure (confidence below `ai.minConfidence`), No change (no pixel
changed inside the region: the model is not asked) or Error — with the confidence, the model's explanation, the
provider, model and time (or "from the cache"), and the exact request sent.

The try sends the same request the runner sends for that region (same crop, prompt and model) and stores the answer
in the same verdict cache, so with `ai.cache` on (the default) the next run reuses it; with the cache off the model is
asked again and may answer differently. With [recorded answers](recorded-answers.md) there is no such cache: the answer is
recorded, and the next run repeats it. Give the region a name: unnamed regions are labelled
differently in a try and in a run, so they do not share the answer. Code regions that overlap the tried region can
change the diff image the model sees.

Changing the rule (or the region) clears the answer; going back to the tried text shows it again.

Each try is a real model request on your key, started only by the button; the server runs one try at a time. Without
an `ai` section the button explains that AI is not configured; a missing key is reported by its variable name.

Verified example: on the demo's `price-change` run, with the local model, the rule "The prices must not change." was
rejected (confidence 0.99) and "Prices may change; the item name and the layout must stay the same." was accepted
(0.97). With the second rule saved, the next run passed replaying the recorded answer, without a model or a key.

Verified example: in the demo's `price-change` variant the latte price changes; an Ignore region drawn over it and
saved made the next run pass, the region absorbing the 66 changed pixels. Ignoring a price is only for the
demonstration; in a real project a price change is a regression to fix or accept as a new baseline.

The editor writes only the regions file of a check that belongs to a run, with the same schema the runners use, and
needs the same token and same-origin protections as review decisions.

### Reviewing a CI run locally

Download the run artifact (the `.eyeshine` directory uploaded by your workflow) and open it from your checkout:

```sh
eyeshine ui --from ~/Downloads/eyeshine-report.zip   # or an extracted directory
```

The runs are read from the artifact (a ZIP is extracted to a temporary directory, removed when the UI stops); accepting
a capture as the new baseline writes it into **your checkout**, under the CI machine's fingerprint
(`eyeshine/baselines/chromium-…-linux/`), ready to commit. ZIP entries are checked before extraction (no absolute
paths or `..`, size and compression-ratio limits).

Recurring noise that you approve again and again should become a region rule (an AI region for dynamic content, a
tolerance region for rendering noise) instead of a review.
