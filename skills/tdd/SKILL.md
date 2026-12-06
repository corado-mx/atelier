---
name: tdd
description: Test-driven development in vertical slices. Agrees the test seams with the user first, then runs red, green, refactor one test at a time. Use when the user wants to build a feature or fix a bug test-first, mentions red-green-refactor or TDD, or asks for tests to drive a change. Not for planning a whole test stack, adding tests to finished code, or property-based tests.
---

# Test-driven development

TDD is the red, green loop. This skill makes that loop produce tests worth keeping: what a good test
is, where tests go, the anti-patterns, and the rules of the loop. Every section applies on every
cycle: read them before and during the loop, not after.

When exploring the codebase, read `GLOSSARY.md` (if it exists) so test names and interface vocabulary
match the project's domain language, and respect ADRs in the area you're touching.

## What a good test is

Tests verify behavior through public interfaces, not implementation details. Code can change
entirely; tests shouldn't. A good test reads like a specification: "user can checkout with valid
cart" tells you exactly what capability exists, and it survives refactors because it doesn't care
about internal structure.

See [references/tests.md](references/tests.md) for examples and
[references/mocking.md](references/mocking.md) for mocking guidelines.

## Seams: where tests go

A **seam** is the public boundary you test at: the interface where you observe behavior without
reaching inside. Tests live at seams, never against internals.

**Test only at pre-agreed seams.** Before writing any test, write down the seams under test and
confirm them with the user. No test is written at an unconfirmed seam. You can't test everything, so
agreeing the seams up front is how testing effort lands on the critical paths and complex logic
instead of every edge case.

Ask: "What's the public interface, and which seams should we test?" Give each proposed seam a
one-line note on what it catches and what it misses, and the folder its test goes in:

| Seam                                     | Test folder         |
| ---------------------------------------- | ------------------- |
| A domain function or use case            | `test/unit/`        |
| An adapter on real technology            | `test/integration/` |
| A feature through its CLI command or API | `test/functional/`  |

The `testing-strategy` skill holds the full map of test kinds, folders and lanes.

## Anti-patterns

- **Implementation-coupled**: mocks internal collaborators, tests private methods, or verifies
  through a side channel (querying the database instead of using the interface). The tell: the test
  breaks when you refactor but behavior hasn't changed.
- **Tautological**: the assertion recomputes the expected value the way the code does
  (`expect(add(a, b)).toBe(a + b)`, a snapshot derived by hand the same way, a constant asserted
  equal to itself), so it passes by construction and can never disagree with the code. Expected
  values must come from an independent source of truth: a known-good literal, a worked example, the
  spec.
- **Horizontal slicing**: writing all tests first, then all implementation. Bulk tests verify
  _imagined_ behavior: you test the _shape_ of things rather than user-facing behavior, the tests go
  insensitive to real changes, and you commit to test structure before understanding the
  implementation. Work in **vertical slices** instead: one test, one implementation, repeat, each
  test a **tracer bullet** that responds to what the last cycle taught you.

## Rules of the loop

- **Seams first.** Stop after proposing the seams and wait for the user's answer. Write no test file
  and no production code until they confirm.
- **Red before green.** Write the failing test first, run it, and see it fail for the reason you
  expect (an assertion, not a typo or a missing import). Then write only enough code to pass it.
  Don't anticipate future tests or add speculative features.
- **One slice at a time.** One seam, one test, one minimal implementation per cycle.
- **Refactor on green only.** Clean up after the slice passes and before the next red, with every
  test still passing. Larger design changes belong to review (the `pr-review` skill), not the loop.

## Check

Each cycle shows its evidence before the next one starts:

1. The confirmed seam list, from the user.
2. The test run that fails, with the failing assertion.
3. The same test passing after the change, with the rest of the lane still green.

A cycle without a red run first is not TDD: delete the test, see it fail on the old code, and redo the
slice.
