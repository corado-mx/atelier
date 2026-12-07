---
name: bend-verification
description: Adds or maintains a formal law for a costly rule with Bend 2 in test/formal/. Proposes the law for a person to add to LAWS.bend, writes a pure Bend model with a deliberately broken twin and the proof, pairs the law with a `law:<name>` property test, and wires the pinned Bend install and proof check into CI. Use when a rule where a bug is costly (app lifecycle, grants, the release gate) needs a proof, when asked to prove, verify or add a law for such a rule, or when PROOF.bend or a model no longer matches the code. Not for running Bend programs or apps, for TLA+, Lean or Quint, or for ordinary property tests.
# profiles: platform app-ts
---

# Bend verification

**Limit, read first.** A Bend proof covers the Bend model, never the TypeScript. Bend cannot read
TypeScript; the model is a rewrite of the rule, and it can drift from the code. Only the paired
`law:<name>` property test ties the model to the real code. Never report a rule as proven; report the
model as proven and the property as passing, separately.

## When a rule deserves a law

All three must hold; otherwise use property tests only (the `property-testing` skill).

| Test                       | Examples that pass                                                                                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A bug in it is costly      | App lifecycle never loses data or leaves nothing running; no read without a grant; dependencies never form a cycle; an image reaches stable only after every earlier gate |
| Tests reach it poorly      | The bug needs a rare order of steps or an input nobody would write by hand                                                                                                |
| It fits a small pure model | Natural numbers, lists, records; no floats, JSON or regular expressions; recursion that ends and is not mutual                                                            |

The owner chose Bend; Quint is the fallback if proofs cost too much. That switch is the owner's call.

## Layout

```text
test/formal/
  LAWS.bend            people own it: one `law <name>:` per rule, under CODEOWNERS
  PROOF.bend           agents write it: one def per law, with the law's name
  <Rule>.bend          the pure model of the TypeScript rule, in its own files
  broken/<Rule>/       a twin of the model with one planted bug, which the check must reject
```

## Steps

1. **Read the TypeScript rule** and every caller that relies on it. List the files and functions the
   model will cover.
2. **Propose the law; do not write it.** People own `LAWS.bend`. Never create or edit it. Put the law
   you propose in your reply or the pull request description, as plain text plus the Bend form, and
   ask the owner to add it. Name it in snake case after the promise (`stable_needs_every_gate`).
3. **Read the language from the tool.** Run `bend guide` and read "Laws and Proofs" and the sections
   your model needs. It prints the guide for the installed version. Never write Bend syntax from
   memory, and never copy syntax into this skill or the repository's docs.
4. **Write the model.** Rules in [references/pure-model.md](references/pure-model.md): pure, in its own
   files, true to the code, each part naming the TypeScript it mirrors.
5. **Write the broken twin** in `test/formal/broken/<Rule>/`: the same model with one planted bug the
   law must catch. See [references/broken-twin.md](references/broken-twin.md).
6. **Write `PROOF.bend`.** One def per law, with the law's exact name. A proof is a program: no
   tactics, no search. Run the check after every change; agents with the checker solve proof tasks
   that agents without it do not.
7. **Pair the property.** Add a fast-check property titled exactly `law:<name>` in `test/unit` or
   `test/integration`: the real TypeScript against a TypeScript reference that follows the model
   line by line. Put the law and the property side by side in the pull request for review. Mechanics
   and the `check-laws.mjs` script are in the `property-testing` skill.
8. **Record the sync point.** At the top of `PROOF.bend`, a comment lists each law, the TypeScript
   files and functions its model covers, and the commit at which someone last confirmed the model
   matches them. Move that commit only after checking the model against the code at the new commit.
9. **Wire CI** as in [references/ci.md](references/ci.md): the pinned archive with its checksum,
   `BEND_NO_TELEMETRY=1`, `--check-only` on every pull request, each twin expected to fail on its
   law, and `--verdict` in place of `--check-only` nightly once the CI spike has run.

## Findings stay findings

When the proof fails because the TypeScript breaks the rule, that is a bug report, not a modeling
problem. Replay the counterexample against the real code step by step. If every step can happen,
report it in the code's words with the harm in one sentence. Do not weaken the law, the model or the
property to get green, and do not change product code unless asked. If a step cannot happen in the
code, the model is wrong: fix the model and say what was wrong.

## When the code changes

Diff the covered files from the recorded sync commit. For each change decide: no effect on the model,
the model no longer matches (update it from the code, not from what makes the proof pass), or the
promise changed on purpose (the owner changes the law, with the evidence cited). Rerun the check and
the twins, then move the sync commit.

## Why Bend is pinned by hand

Bend 2 breaks our "LTS or latest stable, at least 3 days old" rule on purpose. It is under three months
old, has no LTS line, ships many versions a week, and its README says the checker is unproven. We use
it for verification only, never at runtime, pinned to one exact version and archive checksum (Lean
too, for `--verdict`), and update it by hand after reading the changelog.

## Check

From the package folder:

```sh
BEND_NO_TELEMETRY=1 bend test/formal/PROOF.bend --check-only
```

Done when it exits 0 and prints `ALL PROOFS CHECK`, every twin under `test/formal/broken/` exits 1
with `SOME PROOFS FAIL` and the law its `BUG.md` names, and the laws check from the `property-testing` skill exits 0. If `bend` is not installed, the proofs
are unchecked: say so in the report and the pull request, and never call them proven.
