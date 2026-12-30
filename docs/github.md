# GitHub integration

eyeshine reports on pull requests and lets reviewers decide on AI-rescued changes without leaving GitHub:

- a **job summary** and a **comment** with the results of each run: the AI's full explanations and, side by side, the
  **baseline, the actual capture and the differences**;
- a separate **`eyeshine/review` commit status**: red while an AI-rescued change awaits review or was rejected, green
  once people approved everything (make it a required check with branch protection);
- **one box per decision** in the comment (new baseline, only this time, or bug), and the `/eyeshine update`, `approve`
  and `reject` comments, checked against the person's repository permission. A new baseline is committed to the pull
  request branch, and the visual tests run again.

The test job is unchanged: AI-rescued checks do not fail it. Reviewing is a separate signal, so a flaky clock never
blocks a merge, and a real change never merges unseen.

## Workflows

### 1. Your visual tests (pull_request)

```yaml
name: visual
on:
  pull_request:
  workflow_dispatch: # tests the baselines accepted in the pull request
permissions:
  contents: write # images in the comment (branch eyeshine-images); "read" works too, without images
  pull-requests: write
  issues: write
  statuses: write
jobs:
  e2e:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: actions/setup-node@v7
        with: { node-version: 22 }
      - run: npm ci && npx playwright install --with-deps chromium
      - uses: eyeshine-dev/eyeshine@v1
        with:
          command: decisions # what people already decided in the pull request holds
      - run: npx playwright test
      - if: ${{ !cancelled() }}
        uses: eyeshine-dev/eyeshine@v1
```

`eyeshine github` (what the action runs) writes the job summary, posts `eyeshine/review` on the pull request's head
commit and comments the results. Decisions already made in the pull request are applied to the new run when the
evidence is unchanged (the same differences from the same baseline, whatever the ignored areas show); anything else needs
a new review.

**One comment per run.** Results that differ from the previous ones go in a new comment, which says what changed since then
(`home`: ai-rescued → passed). The earlier comment stays as a record, with its images and who decided what, but its boxes
are gone and it links to the next one. A run with the same results updates the last comment, so commits that change
nothing visual do not fill the conversation.

**Decisions before the tests.** `command: decisions` (`eyeshine github decisions`) fetches the decisions made in the pull
request. While the differences are the same, the AI is not asked about them again: a model can answer something else the
second time, and an approved change would fail. Without this step everything works, but that can happen.

**Images.** GitHub has no API to attach images to comments, so eyeshine commits the baseline, actual and diff images
of the checks shown in the comment to a dedicated branch (`eyeshine-images`, created on first use; one commit per run)
and links them by commit sha. In private repositories they are visible to people with access. Without
`contents: write` the comment is posted without images. The branch only holds images: delete or reset it whenever you
like (older comments then lose their pictures). Disable with `images: "false"`.

**Report.** The action uploads the HTML report of the run, one file with its images inside, as an artifact that opens in
the browser, and the comment links it (`Open the full report`). People need access to the repository to open it. When
several jobs of a workflow use the action, give each one its own `report-name`. Disable with `report: "false"`, or set
`report-url` to link a report that you publish yourself. The same report is in every run: `.eyeshine/runs/<id>/report.html`.
It has an index and a search; on a server that blocks scripts, only the index works.

A `workflow_dispatch` run finds its pull request from the branch.

**Pull requests from forks.** GitHub gives them a read-only token, whatever `permissions` say, so eyeshine cannot post
the comment, the images or the `eyeshine/review` status. The results are in the job summary; upload `.eyeshine/runs` as
an artifact to look at the images. What changes:

- The step fails while the run has AI-rescued changes awaiting review: without the status, nothing else would stop an
  unreviewed change from being merged. With nothing to review it succeeds.
- To accept such a change, a maintainer opens the artifact with `eyeshine ui --from <artifact.zip>`, accepts the
  capture as the new baseline and commits it to the pull request branch.
- Do not make `eyeshine/review` a required check if you accept pull requests from forks: it would never arrive.
  Require the job of the visual tests instead.
- Do not switch the workflow to `pull_request_target` to get a write token: it would run the fork's code with it.

On pull requests of the repository itself, a token without the needed permissions is still an error: fix `permissions`.

### GitHub Copilot on GitHub Actions

A model on your own machine cannot be reached from GitHub. Copilot can, also with its free plan
(`provider: { type: "github-copilot", model: "auto" }`):

1. Create a [fine-grained token](https://github.com/settings/personal-access-tokens/new?name=eyeshine&description=Copilot+for+visual+tests&expires_in=90&user_copilot_requests=read)
   of your personal account. The only permission it needs is **Copilot Requests** (account permissions).
2. Save it as the secret `COPILOT_GITHUB_TOKEN` of the repository.
3. Add it to the step that runs the tests, and to no other:

   ```yaml
   - run: npx playwright test
     env:
       COPILOT_GITHUB_TOKEN: ${{ secrets.COPILOT_GITHUB_TOKEN }}
   ```

- The questions count towards the plan of the person who created the token. Without an allowance left, the changed AI
  regions fail: they are never accepted without an answer.
- In a repository of an organization that pays for Copilot, no token is needed: add `copilot-requests: write` to the
  `permissions` and `GITHUB_TOKEN: ${{ github.token }}` to the `env` of the step.
- Pull requests from forks do not receive secrets. Use [recorded answers](recorded-answers.md) for them, or for every run if
  you want the same result each time. This repository does both: `.github/workflows/visual.yml`.

### A model on your own computer

With [recorded answers](recorded-answers.md), your model answers on your computer and GitHub repeats what it said. When a
change has no answer yet, its check fails, and the action uploads the questions as the artifact
`<report-name>-questions`. The comment and the job summary link it and say how to answer:

```sh
npx eyeshine record --from ~/Downloads/eyeshine-report-questions.zip
```

In a monorepo, set `working-directory` in the action to the directory that has the visual tests.

### 2. Review boxes and commands (issue_comment)

```yaml
name: visual review
on:
  issue_comment:
    types: [created, edited]
permissions:
  contents: write # baseline updates: commit to the pull request branch
  actions: write # start the visual tests of a new baseline
  pull-requests: write
  issues: write
  statuses: write
concurrency:
  group: eyeshine-review-${{ github.event.issue.number }}
jobs:
  review:
    if: github.event.issue.pull_request && contains(github.event.comment.body, '/eyeshine')
    runs-on: ubuntu-latest
    steps:
      - uses: eyeshine-dev/eyeshine@v1
        with:
          command: review
          dispatch-workflow: visual.yml # file name of the first workflow
```

`created` handles commands; `edited` handles the boxes (ticking a box edits the comment). This workflow **never checks
out or runs pull-request code**: it runs the published package and reads what it needs from the bot's comment. That
matters because `issue_comment` workflows run with a write token, also for pull requests from forks.

## Reviewing

In the comment of the latest run, each AI-rescued check shows the AI's explanation, the three images and:

```text
Review: ⏳ awaiting review
- [ ] Approve and make it the new baseline
- [ ] Approve only this time, keep the current baseline
- [ ] Reject, it is a bug
```

- **New baseline**, for a change that stays: see [Accepting a new baseline](#accepting-a-new-baseline).
- **Only this time**, for a one-off difference. The baseline does not change and the decision is kept in this pull
  request, so if the difference is still there, the next pull request asks again.

Tick **Approve only this time** or **Reject**: the bot records the decision, updates the line (`✅ approved by …`) and
`eyeshine/review`. The ticked box stays ticked: it shows the current decision.

**Changing your mind.** Untick the box to withdraw the decision, or tick another one to replace it. A new baseline works
in the same way, see [Taking a baseline back](#taking-a-baseline-back). Use the last comment: the earlier ones have no
boxes. Or comment:

```text
/eyeshine approve                         approve, only this time, every AI-rescued change awaiting review
/eyeshine approve <check-id> [...]        approve some checks (ids are listed in the comment)
/eyeshine update <check-id> [...]         make the new captures the baselines
/eyeshine reject <check-id> -- <reason>   reject with a reason: the review status stays red
/eyeshine undo <check-id> [...]           withdraw the decision, or put the previous baseline back
```

- Only people with **write**, **maintain** or **admin** permission decide. Bots never do, and neither does the AI.
- The pull-request author may review their own visual changes, so one person can finish the work. Requiring another
  person to approve the pull request is branch protection's job; to also require someone else for visual changes, set
  `allow-self-approval: "false"`.
- A decision is bound to the evidence hash of the check. If a later push changes the differences, the decision no longer
  applies and the check is awaiting review again.
- The heading and the counts of the comment follow every decision.
- A check that fails (`failed`, `ai-rejected`) has no "only this time": fix it, or accept the capture as the new baseline.

### Accepting a new baseline

Failed, rejected, rescued and new checks have an **Approve and make it the new baseline** box (when the images were
published). Tick it, or comment `/eyeshine update <check-id> [...]`: the bot commits the capture to the pull
request branch as the new baseline (one commit, `eyeshine: accept … new baseline(s)`), marks the box
`committed in <sha> by <you>` and sets `eyeshine/review` to pending on the new commit. More baselines can be accepted
without waiting for the tests.

GitHub never starts the workflows of a commit made by another workflow: their runs wait until someone with write access
presses **Approve workflows to run** at the end of the pull request. With `dispatch-workflow`, eyeshine starts the visual
tests itself (that workflow needs a `workflow_dispatch` trigger, and the review workflow `actions: write`). Your other
workflows still wait for that button; if you press it, the visual tests run a second time. Without `dispatch-workflow`,
the comment asks for it.

- Needs **write** permission (the author may update their own pull request) and `contents: write` in the review
  workflow. Branch protection rules that forbid pushes by GitHub Actions stop it (the bot says why).
- Refused for pull requests from **forks** (the token cannot push to them): download the run artifact and use
  `eyeshine ui --from <artifact.zip>` locally.
- Refused when the branch has new commits since the results: wait for the new run.
- The capture is the image already published in the comment, so what you saw is exactly what is committed.

### Taking a baseline back

Untick the box, tick another one for the same check, or comment `/eyeshine undo <check-id>`: the bot puts the previous
picture back in another commit (or deletes it, if there was none) and starts the visual tests again.

Once the tests pass with the new baseline, its check is not in the results any more. The comment then lists the
**baselines accepted in this pull request**, each with its box, until it is merged. After that, change them with Git.

- It needs the same permission as accepting one.
- Refused when the file is not the accepted capture any more, because another commit changed it: that change would be
  lost.

## Security model

- The comment is trusted only when the bot wrote it: comments by anyone else that imitate it are ignored, so
  nobody can forge approvals by posting a comment.
- When a box is ticked or unticked, only the boxes are read from the edited comment. Decisions are recorded against the comment as
  the bot last wrote it, which is put back first, so editing the hidden data while ticking a box changes nothing.
  Boxes ticked without permission, or Approve and Reject ticked together, are undone and answered.
- Decisions are stored in the comment of the latest run as encoded data, together with the list of reviewable checks and the
  commit that was tested. A review never turns a commit green that has not been tested yet: if you push while a
  decision is being recorded, the next run applies it.
- AI explanations are rendered as plain text (a page under test could try to steer the model into writing links,
  images or mentions). Text from comments is shown as code in the bot's replies.
- People with write access can edit any comment, the bot's included; the audit trail in the comment is as trustworthy
  as your list of writers.
- Baseline updates only write `.png` files at the paths computed by the e2e job (validated: no `..`, nothing under
  `.github/` or `.git/`), only on the pull request's own branch of this repository, only for the commit that was
  tested, and only as a fast-forward.
- The action passes its inputs to the script through environment variables, never by interpolation.

## Without the action

```sh
npx eyeshine github [--report-url <url>] [--no-comment] [--no-images] [--images-branch <name>] [--bot-login <login>]
npx eyeshine github decisions [--bot-login <login>]
npx eyeshine github review [--disallow-self-approval] [--bot-login <login>] [--dispatch-workflow <file>]
```

Set `--bot-login` (or `EYESHINE_BOT_LOGIN`) when the comments are written by a GitHub App or a personal token instead
of `github-actions[bot]`.
