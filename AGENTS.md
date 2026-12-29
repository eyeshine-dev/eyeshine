# AGENTS.md — conventions for humans and coding agents

eyeshine is a local-first visual testing library for Playwright and Cypress with an auditable AI review layer.
Read this file before changing anything.

## Repository layout

```
packages/eyeshine/        the published npm package "eyeshine"
  src/engine/             pure image comparison: decode, diff, regions, displacement, clusters
  src/core/               runtime: config & schemas, naming, hashing, baselines, run manifest, policies
  src/ai/                 vision-model providers, prompts, verdicts, cache
  src/playwright/         Playwright adapter (expect matcher, fixture, reporter)
  src/cypress/            Cypress adapter (command + node plugin)
  src/report/             HTML report of a run
  src/ui/                 review UI: local server and browser app (src/ui/app)
  src/github/             pull-request comment, review boxes and commands, commit status
  src/mcp/                read-only MCP server
  src/cli/                `eyeshine` command line
website/                  website, tutorial (en, es, fr) and reference; its own pnpm project, see website/README.md
apps/demo/                "Whisker Café" demo app + Playwright and Cypress e2e suites exercising every feature
```

### Module boundaries (enforced in review)

| Module                         | May import                                  | Must NOT use                                                          |
| ------------------------------ | ------------------------------------------- | --------------------------------------------------------------------- |
| `engine`                       | `pngjs`, `pixelmatch`, other `engine` files | `node:fs`, `process.env`, network, anything from `core`/`ai`/adapters |
| `core`                         | `engine`, `zod`, `node:*`                   | adapters, `ai` providers                                              |
| `ai`                           | `core` schemas/types, `engine`              | adapters                                                              |
| `playwright`, `cypress`, `cli` | `core`, `engine`, `ai`                      | each other                                                            |

## TypeScript conventions

- TypeScript 7, `strict`, ESM, `moduleResolution: bundler`: **import without file extensions** (`import { x } from "./image"`).
- Named exports only (no `export default`, except config files).
- No `any`. Use `unknown` and narrow it.
- Use `import type` for type-only imports.
- Exported functions have a short doc comment describing behaviour and thrown errors.
- Invalid arguments throw `RangeError` (bad numbers/sizes) or `TypeError` (bad types/formats) with a clear message.
- No `console.*` in library code.
- Prefer small pure functions and plain data (`interface`/`type`), no classes unless they hold state.
- Performance-sensitive loops (pixels) use indexed `for` loops over typed arrays, no per-pixel allocations.

## Tests

- Vitest. Test files live next to the code: `foo.ts` → `foo.test.ts`.
- Import test helpers explicitly: `import { describe, expect, it } from "vitest";`.
- Commands (run from the repo root):
  - one file: `pnpm --filter eyeshine exec vitest run src/engine/image.test.ts`
  - whole package: `pnpm --filter eyeshine test`
  - types: `pnpm --filter eyeshine typecheck`
  - lint/format: `pnpm exec biome check --write <files>`
