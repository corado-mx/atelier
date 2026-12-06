# Record every result in the evidence ledger

`docs/evidence.md` holds one row per skill. A result that is not written down gets rerun until it
looks good.

## Why

The ledger shows whether a skill earned its place, how it was measured, and what was replaced. A
row without the model, run count and grants cannot be compared with the next run.

## Row contents

- Status: `helps`, `no effect`, `untested` (with plan and date), or `kept for safety`.
- Model, Claude Code version, runs per arm, date, the exact command, tool grants and cost.
- Each behavior case's gain with every run's score, and the trigger failures and harness failures.
- Each safety case: runs passed out of runs.
- Replaced results, with why they were replaced.
- The benchmark page the result comes from, `docs/benchmarks/<date>/BENCHMARK.html`.

## Wrong

"helps: Δ +0.40."

## Right

"helps (no overlap): 2026-12-06, claude-sonnet-5-5, 3 runs per arm, `claude plugin eval . --case
'notes.*' --runs 3 --no-publish --allow-tools 'Write(*)'`, $0.90. `behavior` with 1.00, 1.00, 0.80;
without 0.40, 0.60, 0.40. No trigger failures."

Below 3 runs per arm the status stays `untested`, whatever the gain.
