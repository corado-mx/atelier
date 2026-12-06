# Keep the concerns apart

**Rule.** Print each concern's findings under its own heading, in the order the panel lists them.
Never merge two concerns into one list, rerank findings across concerns, or pick one "worst issue"
for the whole review. The summary line names the worst finding within each concern.

**Why.** A change can follow every project rule and still build the wrong thing, or match the spec
and break the rules. When the two lists merge, the louder one hides the other. Separate lists also
show which reviewer found what, so the team can retire a reviewer that never finds anything.

**Wrong:**

```md
Top issues:

1. Missing test for the retry path
2. Retries a POST that is not idempotent
3. Spec asks for 5 retries, code does 3
```

**Right:**

```md
## correctness

- F1 blocker `src/api.ts:42`: retries a POST that is not idempotent.

## spec

- F2 should `src/api.ts:12`: the spec asks for 5 retries ("Retry up to 5 times"); the code does 3.

## tests

- F3 should `src/api.test.ts:30`: no test covers the retry path.

Worst per concern: correctness F1 (blocker); spec F2 (should); tests F3 (should).
```
