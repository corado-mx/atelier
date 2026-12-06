# Tune against held-out cases, and never loosen a grader

Tuning a skill on the cases that grade it fits the skill to those cases. A held-out case shows
whether the change generalizes.

## Why

- A rewrite that pastes a case's nouns into the skill passes that case and nothing else.
- Loosening a grader after a bad result turns the eval into a mirror of the current text.
- A description that summarizes the steps makes the agent follow the summary and skip the body.

## Rules

1. Read the failing transcripts. Describe the failing behavior in the skill, in general terms.
2. One idea per round. Stop after two rounds with no gain beyond the noise bar.
3. Keep at least one held-out case (tag it `holdout`) that tuning never reads. If tuned cases improve
   and the held-out case does not, revert.
4. With only one to three behavior cases, do not split them. Call the result directional, then
   write one new case after tuning and run it once as the held-out check.
5. A grader changes only when it was wrong for both arms, and then both arms run again. A changed
   case must still fail on the text it was written against. Change a prompt only as a last resort.
6. Descriptions say when to use the skill, never how it works. Tune a description on a split of
   about 20 should and should-not prompts, then confirm it on the real trigger cases next to the
   other skills.

## Wrong

The `behavior` case fails on "unchecked", so the grader changes to accept "not proven".

## Right

The grader stays. The ledger records the failure, and the skill text explains why the exact word
matters.
