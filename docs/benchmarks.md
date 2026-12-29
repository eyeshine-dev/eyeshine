# Benchmarks

These benchmarks measure the comparison engine: the pixel diff, region handling, diff image rendering and PNG
encode/decode. That is the part of a check that does not depend on the browser. Browser capture time depends on the
page and the runner and is not measured here. The images are synthetic, seeded page-like images (text lines on
white), so results compare across machines and commits.

## Running them

```sh
pnpm --filter eyeshine build
cd apps/demo && node scripts/bench.mjs [--runs 15] [--json bench.json]
```

The full CI matrix (`.github/workflows/matrix.yml`, D-029) runs them on a GitHub-hosted Linux runner and shows the
table in the job summary.

## Scenarios

The compare cases run at every size in the results table; the extras run at 1920×1080:

- **identical** — no change.
- **small-change** — a 120×20 px block inverted, like a changed word.
- **large-change** — the bottom half inverted.
- **noise** — 1% of the pixels shifted by 3 levels, like anti-aliasing jitter — below the default threshold, so 0 differing pixels.
- **"20 ignore regions"** — the small change with 20 ignore rectangles.
- **"diff image"** — rendering the diff overlay.
- **PNG encode/decode** — encoding a 1920×1080 image to PNG and decoding it back.

## Results

### Developer workstation

Node v22.22.0 · linux-x64 · AMD Ryzen 7 7800X3D 8-Core Processor · 15 runs per case (median and p95, ms)

| Case                                     | Size      | Megapixels | Median (ms) | p95 (ms) | Megapixels/s |
| ---------------------------------------- | --------- | ---------: | ----------: | -------: | -----------: |
| compare, identical                       | 1280×800  |       1.02 |         9.6 |     12.9 |          107 |
| compare, small-change                    | 1280×800  |       1.02 |        24.3 |     27.4 |           42 |
| compare, large-change                    | 1280×800  |       1.02 |        60.4 |     65.5 |           17 |
| compare, noise                           | 1280×800  |       1.02 |        15.0 |     18.4 |           68 |
| compare, identical                       | 1920×1080 |       2.07 |        11.9 |     15.3 |          174 |
| compare, small-change                    | 1920×1080 |       2.07 |        50.6 |     55.9 |           41 |
| compare, large-change                    | 1920×1080 |       2.07 |       127.9 |    132.5 |           16 |
| compare, noise                           | 1920×1080 |       2.07 |        35.0 |     39.5 |           59 |
| compare, identical                       | 1280×6000 |       7.68 |        43.8 |     62.9 |          175 |
| compare, small-change                    | 1280×6000 |       7.68 |       180.8 |    198.2 |           42 |
| compare, large-change                    | 1280×6000 |       7.68 |       485.4 |    501.2 |           16 |
| compare, noise                           | 1280×6000 |       7.68 |       118.7 |    124.8 |           65 |
| compare, identical                       | 3840×2160 |       8.29 |        47.9 |     69.7 |          173 |
| compare, small-change                    | 3840×2160 |       8.29 |       176.4 |    184.9 |           47 |
| compare, large-change                    | 3840×2160 |       8.29 |       545.8 |    564.1 |           15 |
| compare, noise                           | 3840×2160 |       8.29 |       115.0 |    129.4 |           72 |
| compare, small-change, 20 ignore regions | 1920×1080 |       2.07 |        47.8 |     51.1 |           43 |
| diff image                               | 1920×1080 |       2.07 |        14.0 |     15.0 |          149 |
| PNG encode                               | 1920×1080 |       2.07 |        77.6 |     82.5 |           27 |
| PNG decode                               | 1920×1080 |       2.07 |        22.6 |     35.4 |           92 |

### GitHub-hosted runner (ubuntu-latest)

Node v24.22.3 · linux-x64 · AMD EPYC 9V45 96-Core Processor · 15 runs per case (median and p95, ms)

| Case                                     | Size      | Megapixels | Median (ms) | p95 (ms) | Megapixels/s |
| ---------------------------------------- | --------- | ---------: | ----------: | -------: | -----------: |
| compare, identical                       | 1280×800  |       1.02 |         8.6 |     16.2 |          119 |
| compare, small-change                    | 1280×800  |       1.02 |        22.1 |     74.0 |           46 |
| compare, large-change                    | 1280×800  |       1.02 |        52.2 |     70.2 |           20 |
| compare, noise                           | 1280×800  |       1.02 |         7.3 |     16.0 |          141 |
| compare, identical                       | 1920×1080 |       2.07 |        12.2 |     19.8 |          171 |
| compare, small-change                    | 1920×1080 |       2.07 |        29.4 |     37.8 |           71 |
| compare, large-change                    | 1920×1080 |       2.07 |       100.5 |    104.3 |           21 |
| compare, noise                           | 1920×1080 |       2.07 |        17.1 |     23.0 |          121 |
| compare, identical                       | 1280×6000 |       7.68 |        43.0 |     52.7 |          179 |
| compare, small-change                    | 1280×6000 |       7.68 |       109.5 |    121.9 |           70 |
| compare, large-change                    | 1280×6000 |       7.68 |       365.7 |    667.2 |           21 |
| compare, noise                           | 1280×6000 |       7.68 |        62.2 |     65.6 |          123 |
| compare, identical                       | 3840×2160 |       8.29 |        43.0 |     45.6 |          193 |
| compare, small-change                    | 3840×2160 |       8.29 |       113.8 |    127.5 |           73 |
| compare, large-change                    | 3840×2160 |       8.29 |       395.3 |    482.2 |           21 |
| compare, noise                           | 3840×2160 |       8.29 |        65.8 |     73.6 |          126 |
| compare, small-change, 20 ignore regions | 1920×1080 |       2.07 |        32.8 |     53.4 |           63 |
| diff image                               | 1920×1080 |       2.07 |        12.0 |     16.7 |          173 |
| PNG encode                               | 1920×1080 |       2.07 |        76.3 |     85.0 |           27 |
| PNG decode                               | 1920×1080 |       2.07 |        33.5 |     42.1 |           62 |

The runner is a shared virtual machine: its p95 column varies more between runs than the workstation's.

## Reading the numbers

- Identical images are the fast path: about 175 megapixels/s at 2+ megapixels (11.9 ms at 1920×1080, 43.8 ms at 1280×6000, 47.9 ms at 3840×2160).
- Cost grows with the amount of change: large-change is the slowest case, about 16 megapixels/s (545.8 ms at 3840×2160), because every differing pixel is classified and clustered.
- A typical 1280×800 viewport check takes about 10 ms when nothing changed (9.6 ms) and about 25 ms for a small change (24.3 ms).
- PNG encoding of a full-HD capture (about 78 ms) costs more than comparing it: 11.9 ms for identical images and 50.6 ms for a small change at 1920×1080.
- The two machines are close. On the cases with changes the GitHub runner (Node 24) takes 9% (1280×800) to 42%
  (small change at 1920×1080) less time than the workstation (Node 22); the Node version is a likely reason, but it
  was not measured separately.
