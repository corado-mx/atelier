# Publish each benchmark as a page the gate agrees with

A benchmark ends with a committed `docs/benchmarks/<date>/BENCHMARK.html`, rendered by
`scripts/report-html.mjs` from the raw reports, and a link to it in `docs/evidence.md`.

## Why

- Raw reports stay out of the repository, so without the page the per-run scores are gone once the
  cache is cleared. The ledger row holds the numbers; the page shows whether the arms overlap.
- The page takes every verdict from `scripts/eval-gain.mjs`, the gate CI runs. A summary written by
  hand, or by another script, drifts from the gate and starts an argument about which one is right.
- Each page carries its own verdicts and gains, so the next benchmark's page can show each skill's
  gain over time from `--history` without the old reports.

## Wrong

A ledger row that says "helps, see the run in my cache", or a page assembled by hand from
`summary.json` with its own idea of "helps".

## Right

```sh
node skills/skill-evals/scripts/report-html.mjs <bench-folder>/2026-12-20 \
  --history docs/benchmarks/2026-12-06/BENCHMARK.html --json
```

Commit the page with the ledger update, and add it to "Benchmark pages" in `docs/evidence.md`.
Render one page per benchmark, not one per case: the gate reads a skill's cases together.
