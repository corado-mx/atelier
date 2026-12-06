---
name: property-testing
description: Writes property-based tests with fast-check and Vitest in TypeScript, or Hypothesis and pytest in Python. Finds properties from the code's shape, sets the pull-request lane (fixed seed, 100 runs) and nightly lane (new logged seed; 10,000 fast-check runs or 5,000 Hypothesis examples, over unit and integration tests), writes stateful tests for lifecycles, replays a failure from its seed, and titles each formal law's property `law:<name>`, checked by a script. Use when adding property tests, arbitraries or strategies, a stateful or model-based test, replaying a fast-check or Hypothesis failure, or checking that every law in LAWS.bend has a passing property. Not for fuzzing binaries, mutation testing, or example-based unit tests.
---

# Property testing

A property states what must hold for every valid input; the library generates the inputs and shrinks
a failure to the smallest one. Use fast-check with `@fast-check/vitest` in TypeScript and Hypothesis
with pytest in Python. Read the installed versions from the lockfile before writing code; APIs
differ between major versions.

## Find the properties

1. **Read the code and what it promises.** Docs, types, comments, the spec, the tests that exist.
   Keep only properties you have evidence for; a guessed property produces noise, not bugs.
2. **Read how callers use it.** The real input ranges and the guarantees callers rely on come from
   call sites, not from the signature.
3. **Write a few strong properties**, not many weak ones. Map the code's shape to a property with
   [references/function-shapes.md](references/function-shapes.md). Strongest first: model
   comparison, round-trip, idempotence, invariant.
4. **Run them and classify every failure** before changing anything (below).

If no property beats an example test for this code, say so and stop.

## Where properties live

Properties live inside `test/unit` and `test/integration` beside the example tests of the same unit,
in the same `.test.ts` or `test_*.py` files. There is no `test/property` folder. A setup file sets the
lanes; it is the only place seeds and run counts are set.

| Lane         | fast-check                                                                                | Hypothesis                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Pull request | `fc.configureGlobal({ seed: <constant>, numRuns: 100 })`                                  | the built-in `ci` profile (loads when `CI` is set): derandomized, no deadline, no example database   |
| Nightly      | a new seed each run, printed in the log; `numRuns: 10_000` with `interruptAfterTimeLimit` | a `nightly` profile: 5,000 examples (`max_examples=5000`), not derandomized, seed passed and printed |

The fixed seed makes pull requests repeatable but means they check the same 100 cases every time, so
the nightly seed must change. Setup files for both libraries are in
[references/lanes.md](references/lanes.md).

## Writing rules

- Put constraints in the generator (`fc.integer({ min: 1 })`, `st.integers(min_value=1)`), not in a
  filter or `assume` that throws most inputs away.
- Do not cap sizes unless the code itself has a limit.
- Never restate the implementation in the property. Compare with a simpler reference, an inverse, or
  a fact, not with the same algorithm.
- A property must assert. A predicate that returns nothing, or an async body whose promise is not
  awaited or returned, passes on every input.
- Generate valid domain values with builders from `test/src`, so every test shares one definition of
  "a valid order".
- Freeze time and randomness through injected ports; the library's seed must decide every input.

## Stateful tests

Lifecycles (install, upgrade, rollback, restart, restore) break in the order of steps, which no
single-call property reaches. Generate random command sequences, run each on the real code and on a
small model, and check the rules after every step: fast-check commands with `fc.asyncModelRun`, or a
Hypothesis `RuleBasedStateMachine`. Recipes for both are in
[references/stateful.md](references/stateful.md).

## When a property fails

Classify before fixing:

| Label              | Meaning                                               | Action                                                     |
| ------------------ | ----------------------------------------------------- | ---------------------------------------------------------- |
| Wrong property     | The property claims something the spec never promised | Fix the property; say why in the commit                    |
| Undecided behavior | The spec says nothing about this input                | Stop and ask the owner; do not pick an answer              |
| Real bug           | The code breaks a promise                             | Keep the property, replay the counterexample, fix the code |

Never weaken a property, narrow its generator or lower its runs to get green. Replay steps are in
[references/replay.md](references/replay.md): the fix pull request replays the failure in one test,
then removes the replay settings once the fix is in.

## Laws and their properties

A package with `test/formal/LAWS.bend` pairs every law with exactly one property:

- The test title is exactly `law:<name>`, the law's name after `law`, with nothing before or after.
  `test.prop(...)('law:stop_leaves_nothing_running', ...)`. `@fast-check/vitest` adds
  ` (with seed=<n>)` to the reported title; the check removes it.
- The property is a model comparison: the real TypeScript against a small TypeScript reference
  written to follow the Bend model line by line.
- Matching names do not prove matching meaning. Put the law text and the property side by side in the
  pull request so a reviewer compares them.
- Writing the model and the proof is the `bend-verification` skill.

## Vendor skill

fast-check's author ships `javascript-testing-expert` (MIT). It is an optional install, never a copy.
Where it disagrees with this skill on file layout, this skill wins.

## Check

Run the lane that holds the new properties and confirm they pass with the pull-request settings. Then
break the behavior each property covers once, confirm the property fails and prints a seed, and
restore it.

In a package with `test/formal/LAWS.bend`, also run the laws check on the report of the run that just
finished, from the package folder:

```sh
pnpm exec vitest run --project unit --project integration --reporter=json --outputFile=vitest-report.json
node <this-skill-folder>/scripts/check-laws.mjs --laws test/formal/LAWS.bend --report vitest-report.json --json
```

It exits 1 when a law has no passing property, a `law:` test names no law, a law or a property title
repeats, a matching test was skipped, or no laws were found. Exit 0 means every law has its one
passing property.
