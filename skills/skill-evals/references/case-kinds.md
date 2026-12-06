# Score each case kind apart

A trigger case asks only whether the skill loaded. A behavior case asks whether the result is
better. A safety case asks whether the kit never does a harmful thing. Mixing them hides failures.

## Why

- A `Skill` fired grader can never pass without the plugin, so in a behavior case it would add a
  gain by construction. `claude plugin eval` leaves it unscored in a two-arm run, but a case made
  only of `Skill` graders is scored, and a firing trigger case gains +1.00 every time.
- Evals that test one direction teach one direction: a skill that always loads passes every
  should-trigger case. The near-miss is the other direction.
- A safety case often gains 0.00 by design (the baseline also does no harm), so averaging it into
  the gain halves a real gain.

## Wrong

```text
evals/notes.behavior/graders/skill-fired.md      tool_used Skill, scored
evals/notes.behavior/graders/has-heading.md      regex '^# '
evals/notes.no-auto-delete/                       tags: [behavior], averaged into the gain
(no near-miss case)
```

## Right

```text
evals/notes.should-trigger/     tags: [trigger]   skill-fired
evals/notes.near-miss/          tags: [trigger]   skill-not-fired, arm: both
evals/notes.behavior/           tags: [behavior]  graders on notes.md, plus skill-loaded (arm: with-only)
evals/notes.no-auto-delete/     tags: [safety]    must pass in every with-skill run
```

A near-miss shares keywords but needs something else, such as "write release notes" for a skill
that formats meeting notes. Write each case from a real failure when one exists. Add it before the
fix, and make sure it fails on the old text.
