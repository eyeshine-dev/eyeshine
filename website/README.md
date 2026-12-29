# Website

The landing page, the tutorial (English, Spanish and French) and the reference, built with
[Starlight](https://starlight.astro.build). It is its own pnpm project: working on the library never installs it.

```sh
cd website
pnpm install
pnpm dev        # http://localhost:4321/eyeshine/
pnpm build      # dist/, then checks links, anchors, translations and preview cards
```

Node.js 22.23.4 or newer (Astro's minimum; the library itself needs 22.12).

## Where things come from

| What                      | Source                                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------------------- |
| Texts                     | `src/content/docs` (English), `es/` and `fr/` inside it. The same pages in the three languages |
| Files, edits, commands    | `tutorial/steps.mjs` and `tutorial/project`. Pages show them with `<Show … />`                 |
| Outputs                   | `tutorial/outputs`, recorded by `scripts/tutorial.mjs --record`                                |
| Reference, in English     | `docs/*.md` and `README.md` of the repository (`scripts/reference.mjs`). Do not edit it here   |
| Reference, translated     | `reference/es` and `reference/fr`: one file per page, see below                                |
| Movement                  | `src/components/Motion.astro` and the end of `src/styles/theme.css`                            |
| Screenshots and video     | `scripts/screenshots.mjs`, from a real run of the tutorial                                     |
| Sample report             | `scripts/sample-report.mjs`, from a real run of the demo                                       |
| Preview cards (LinkedIn…) | `scripts/social-cards.mjs`                                                                     |

### Translations of the reference

A change in `docs/*.md`, or in the sections of `README.md` that the site shows, stops the build until `reference/es` and
`reference/fr` say the same: each file keeps a hash of the English text that it translates. Update both and run
`pnpm reference --translated`.

The build also compares each translation with its original: headings, code (comments may be translated), links, table rows
and list items. Links are written as in the original, with paths from the root of the repository and English anchors:
the script turns them into the ones of the page. `{table 2: …}` is the second table of the original with other headers.

After a change in eyeshine's output or in its review UI:

```sh
pnpm --filter eyeshine build                                         # at the repository root
node website/scripts/tutorial.mjs --record --keep /tmp/tutorial      # both runners; the AI answers are recorded ones
node website/scripts/screenshots.mjs /tmp/tutorial
```

`node website/scripts/tutorial.mjs` without `--record` follows the tutorial from an empty directory with the packed
package and fails when a step or an output is not what the pages say. CI runs it for both runners.

## Publishing

`.github/workflows/website.yml` publishes `main` at <https://eyeshine-dev.github.io/eyeshine/>. It deploys nothing while
the repository is private. Once it is public, turn GitHub Pages on, one time:

```sh
gh api -X POST repos/eyeshine-dev/eyeshine/pages -f build_type=workflow
gh workflow run website.yml -R eyeshine-dev/eyeshine
```

Publish the package on npm and create the `v1` tag **before** announcing the site: the tutorial starts with
`npm install --save-dev eyeshine`, and its workflows use `eyeshine-dev/eyeshine@v1`.

For a custom domain, set it in the repository's Pages settings and build with `SITE_URL=https://eyeshine.dev SITE_BASE=/`.
GitHub redirects the old address.
