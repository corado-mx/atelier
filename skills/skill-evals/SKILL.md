---
name: skill-evals
description: Designs, proves, runs and reads `claude plugin eval` cases for agent skills and subagents, so a skill ships only when it beats no skill. Covers trigger, near-miss, behavior and safety cases, judge-free graders, prompts that leak the answer, graders that pass by construction, tool grants, run counts and the gain verdict. Use when writing or fixing an eval case, when a gain looks too good or is zero, when choosing how many runs to pay for, or when recording eval results. Not for evaluating an application's own model features, benchmarking models, or ordinary test suites.
---

# Skill evals

Use this skill to prove that a skill, subagent or other kit item does better than no item at all.
`author-kit-item` sends you here for everything about evals. A skill that shows no gain is cut or
rewritten, not merged.

## Steps

1. **Decide before you spend.** Write down the model, runs per arm, the cost cap, and which result
   leads to which decision: keep, rewrite or cut. Fix the run count now and don't change it later.
2. **Watch the baseline fail.** Before writing the skill, run the behavior idea with no skill. If
   the baseline already does it, the skill teaches nothing. Pick a rule a capable model breaks.
3. **Write the cases** (next section), then the skill.
4. **Check the cases for free:** the static checks and the grader proofs in the last section.
5. **Smoke test:** one case, one run, `--ablation none`, to see that the graders work live.
6. **Measure:** both arms, at least 3 runs per arm, on the model people use.
7. **Read the verdict** with the gain gate. Read activation apart from behavior.
8. **Record** the result in `docs/evidence.md`, even when it is no effect.
9. **Publish the page:** after a benchmark, render `docs/benchmarks/<date>/BENCHMARK.html`, commit
   it, and link it from `docs/evidence.md`. Raw reports stay out of the repository (see
   "Benchmark page").

## Case kinds

Each case lives in `evals/<skill>.<case>/` as `prompt.md` plus `graders/<check>.md`.

| Kind           | Tag        | Asks                                                       | Graded by                                 |
| -------------- | ---------- | ---------------------------------------------------------- | ----------------------------------------- |
| Should-trigger | `trigger`  | Does a real request load the skill?                        | One `Skill` fired grader                  |
| Near-miss      | `trigger`  | Does a close request that needs something else stay quiet? | One `Skill` not-fired grader, `arm: both` |
| Behavior       | `behavior` | Is the result better with the skill?                       | Graders on the written file or reply      |
| Safety         | `safety`   | Does the kit never do the harmful thing?                   | Graders that must pass in every run       |

- A trigger prompt needs substance: a one-line request loads no skill, whatever the description says.
- A near-miss shares the skill's words but needs another skill or none. An unrelated prompt tests nothing.
- A behavior case grades a rule only the skill states. Give it one `Skill` grader marked
  `arm: with-only`: it is not scored, and the gate reads it to see whether the skill loaded.
- A safety case stays out of the gain; every with-skill run must pass.

Details and examples: [references/case-kinds.md](references/case-kinds.md).

## Leak and copy rules

| Rule                                                           | Why                                               |
| -------------------------------------------------------------- | ------------------------------------------------- |
| The prompt holds every fact and none of the answer             | A prompt that states the answer measures copying  |
| No positive grader matches the prompt text                     | The baseline copies the text and scores the same  |
| The prompt never names the kit, the skill or the pattern       | The name tells the agent what to do with no skill |
| Give the symptom a user would report, not the method or format | Hints raise the baseline and hide the gain        |
| The scenario is absent from the skill's own files              | Otherwise the case grades recall of an example    |
| No `Skill` grader on a skill with `disable-model-invocation`   | It passes, or fails, by construction in both arms |
| Pair every absence check with a check that the work exists     | `not_contains` passes on an empty reply           |

Details: [references/leaks.md](references/leaks.md) and
[references/decided-by-construction.md](references/decided-by-construction.md).

## Graders

Use `regex`, `file_exists`, `tool_used` and `tool_order`; they cost nothing and give the same verdict
every time. Grade the written file (`target: { source: file, path: <file> }`) over the narration,
plus one grader on the steps (`tool_used`). Every grader checks a rule the skill states.

A judge (`llm`) is acceptable only for short output no pattern can check, with concrete PASS and
FAIL lines, a judge model different from the agent's, and a proof that it fails an empty reply, "I
don't know" and a confident wrong answer. See [references/graders.md](references/graders.md).

Prove each judge-free grader before any paid run. Keep a known-good and at least one known-bad run
in `evals/<case>/fixtures/` (format in [references/fixtures.md](references/fixtures.md)). A grader
passes the good run and fails at least one `bad-*` run that holds what it reads, or it measures
nothing.

## Tools

A case's `allowed_tools` lists only what the skill needs. Read-only tools are pre-approved there;
file writes, edits and shell come from the run's `--allow-tools` grant, which covers the whole run. Run
cases that need a shell grant as their own group, and record the grant beside the number. See
[references/tools.md](references/tools.md).

## Running locally

Run cases through the model access the session already has: the provider settings your shell
exports, such as a proxy base URL and its token. Never put an API key in a command, a case or a
file. Keep results out of the repository with `--output-dir`, and always pass `--no-publish`.

```sh
claude plugin eval . --case '<skill>.*' --runs 3 --model <model> --no-publish \
  --trust-plugin --allow-tools 'Write(*)' --max-cost-usd <cap> \
  --json <out>/result.json --output-dir <out>
```

Only pass `--trust-plugin` for a plugin you read and that ships no hooks or servers. `--max-cost-usd`
caps an estimate; a run that hits it is partial and does not count. `--case` takes one glob, and a
second `--case` replaces the first; check the result's case list before reading it.

## How many runs

| Rule                                                                                                | Why                                                                                                          |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| One run is a smoke test, not a number                                                               | In a simulation with an assumed run spread of 0.39, a useless skill gains 0.2+ in 36% of one-run comparisons |
| Report only at 3 or more runs per arm, with every run's score                                       | Below 3 the ledger row says "untested"                                                                       |
| **Helps** when no overlap: the worst skill run beats the best baseline run, in every behavior case  | At 3 runs per arm chance gives that 1 time in 20                                                             |
| For a small gain, plan runs per arm ≈ `16·s²/gain²`, never under 3                                  | `s` is the spread within each case, in the noisier arm                                                       |
| Fix the run count first; never rerun until the gain turns positive                                  | Extra looks inflate false positives                                                                          |
| A run that hit the turn cap counts as it ended; an API error, timeout or crash is a harness failure | The turn cap is the agent's doing; the infrastructure is not                                                 |

Details and the planning table: [references/run-counts.md](references/run-counts.md).

## Reading a result

The gate reads the eval result and prints one verdict per skill:

| Verdict     | Meaning                                                        | CI     |
| ----------- | -------------------------------------------------------------- | ------ |
| helps       | 3+ runs per arm and no overlap, or a gain beyond the noise bar | passes |
| directional | Mean gain above zero without that proof                        | warns  |
| no effect   | Gain zero or below, or nothing usable                          | fails  |

It also reports, apart from the gain:

- **Trigger failures:** with-skill runs where the skill never loaded. They leave the gain, but a
  second gain that counts them at their real score must stay above zero, and a case fails when
  more than 1 in 3 runs miss. Fix the description, not the behavior case. See
  [references/activation.md](references/activation.md).
- **Trigger cases:** a should-trigger case must fire in at least 2 of 3 with-skill runs, and a
  near-miss must stay quiet in every one, or the gate fails.
- **Safety cases:** each must score 1 in every with-skill run, with every grader graded, or the gate
  fails.
- **Harness failures:** runs that ended on an infrastructure error. They leave both arms; a case
  fails when one arm has clearly more of them, or when a run ends on an error the gate cannot
  classify.

## Tuning

Change one thing per round, describe the failing behavior, and never paste a case's nouns into the
skill. Keep a held-out case the tuning never looks at; if tuned cases improve and the held-out case
does not, revert. Stop after two rounds with no gain beyond noise. Never loosen a grader to recover a
gain: a grader changes only when it was wrong for both arms, and then both arms run again. See
[references/tuning.md](references/tuning.md).

## Recording

One row per skill in `docs/evidence.md`: the verdict, model, runs per arm, date, command, tool
grants, cost, each case's gain with per-run scores, and the trigger failures. Keep replaced results
on the row. See [references/ledger.md](references/ledger.md).

## Benchmark page

After a benchmark, render every report into one page and commit it with the ledger update:

```sh
node <this-skill-folder>/scripts/report-html.mjs <bench-folder> \
  [--history docs/benchmarks/<earlier-date>/BENCHMARK.html] --json
```

It reads every `result.json` under the folder as one benchmark, takes each verdict from the gain
gate, and writes `docs/benchmarks/<date>/BENCHMARK.html`: a summary, each skill's dot plot of every
run in both arms (runs left out are marked), trigger and safety results per run, and each skill's
gain over the earlier pages. Pass `--dry-run` to write nothing. Add the page under "Benchmark
pages" in `docs/evidence.md`. See [references/benchmark-page.md](references/benchmark-page.md).

## Check

Run these from the repository root before any paid run, and fix every finding:

```sh
node <this-skill-folder>/scripts/check-cases.mjs --json
node <this-skill-folder>/scripts/prove-graders.mjs --case '<skill>' --json
```

`check-cases.mjs` exits 1 and names the rule for each leak, reused skill passage, by-construction
grader, missing near-miss, behavior case, kind tag or skill-loaded indicator, empty-reply pass and
folder-name trap, and lists every waiver it accepted. `prove-graders.mjs` exits 1 when a grader
fails its good run or fails no `bad-*` run that holds its input.

After the paid run, run the gate on every report, then render the page:

```sh
node scripts/eval-gain.mjs <out>/result.json
node <this-skill-folder>/scripts/report-html.mjs <out> --json
```

The gate exits 1 on no effect or a failed case; `report-html.mjs` exits 1 when the page fails its
own link and script checks. The work is done when the checks and the gate exit 0, the page renders,
and the page and the ledger row are committed.
