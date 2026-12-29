# Contributing

Thank you for helping. Bug reports, ideas, documentation and code are all welcome.

- **Found a bug or have an idea?** [Open an issue](https://github.com/eyeshine-dev/eyeshine/issues/new/choose).
- **Found a security problem?** Do not open an issue: see [SECURITY.md](SECURITY.md).
- **Want to change something big?** Open an issue first, so that nobody works in vain. [DECISIONS.md](DECISIONS.md)
  says why things are the way they are.

## Set up

You need Node.js 22.12 or newer and [pnpm](https://pnpm.io/installation).

```sh
pnpm install
pnpm check # lint, types and unit tests: what CI runs
```

`pnpm exec biome check --write .` fixes the format. [AGENTS.md](AGENTS.md) has the layout of the repository and the
conventions of the code.

## Try it in the demo

`apps/demo` is a small site with visual tests in Playwright and Cypress. The answers of the AI are recorded, so you need
no model and no key.

```sh
pnpm --filter eyeshine build
pnpm --filter @eyeshine/demo exec playwright install chromium
pnpm --filter @eyeshine/demo e2e
pnpm --filter @eyeshine/demo e2e:regressions # the broken variants must fail as expected
```

For Cypress, run `pnpm --filter @eyeshine/demo exec cypress install` once, and then `cy` and `cy:regressions` instead.

The baselines in the repository are the ones of Linux. On macOS or Windows the first run creates yours: do not commit
them.

## Send a pull request

- Add a test that fails without your change.
- Update the documentation in the same pull request. For a new feature, also add its row to
  [docs/feature-matrix.md](docs/feature-matrix.md) and run `pnpm verification`.
- The website is in English, Spanish and French. When a page of `docs/` or its part of `README.md` changes, its build
  stops until both translations say the same: [website/README.md](website/README.md#translations-of-the-reference). If
  you do not speak them, say so in the pull request and leave them to us.
- In pull requests from forks, the results of the visual tests are in the summary of the job. GitHub does not let the
  workflow write a comment there.

Maintainers publish new versions as [RELEASING.md](RELEASING.md) says.

Your contribution is published under the [MIT license](LICENSE) of the project.
