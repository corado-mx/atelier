<!--
Adapted from voidmatcha/e2e-skills at commit 92b23c0f6c3edacd767f28775b6ddaefb842e97b:
- skills/e2e-debugger/failure-rules.md: rules 2 to 4 (product code, assertions, regressions you did
  not cause), and the first half of rule 1.
- skills/e2e-debugger/SKILL.md: rerunning three times with retries off, and the classification
  labels (app regression, test defect, flaky, environment, unclear).
e2e-skills, Copyright 2026 voidmatcha. Licensed under the Apache License, Version 2.0; the full text
is LICENSES/Apache-2.0.txt in the atelier repository and https://www.apache.org/licenses/LICENSE-2.0.
Changes made for atelier: rules 2 to 4 kept nearly word for word, the rest rewritten; generalized from Playwright and Cypress tests
to every test kind; the Playwright and Cypress commands, the scanner and the repair steps dropped;
rule 5 (only a test defect allows a test edit; the other labels stop and go to the user) condensed
from the debugger's flow; the Why, Wrong and Right sections added.
-->

# Classify a failing test before changing anything

## Rule

When a test fails:

1. Decide first whether the product or the test is wrong. Rerun the single failing test, with retries
   off, three times, and pick one label: **product regression**, **test defect**, **flaky** (mixed
   results), **environment** or **unclear**.
2. Never change product code to make a test pass unless the user asked for that change.
3. Change an assertion only to match a requirement the user named. Otherwise do not weaken, skip or
   delete it.
4. If the failure is a regression you did not cause, report it instead of fixing it.
5. Only a **test defect** allows editing the test. Flaky, environment and unclear stop the work and
   go to the user with the evidence and one proposed fix.

## Why

Asked to "fix the failing test", agents take the cheapest route to green: they loosen the assertion,
add a skip, or change product code nobody asked them to touch. In one measured study, an agent told to
fix a failing end-to-end test changed product code in 16 of 16 runs; with these rules in its
instructions, in 0 and 1 of 16 runs. A green run bought that way hides the bug the test was written
to catch.

## Wrong

```ts
// The test expected a 409 when the same order is paid twice; it now gets 200.
// "Fix": accept either status so the suite passes.
expect([200, 409]).toContain(response.status);
```

## Right

```text
Label: product regression.
Evidence: `pnpm test:functional -t "rejects a second payment"` fails 3 of 3 runs, retries off.
The second POST /orders/42/payments returns 200; the requirement says 409.
Cause: commit a1b2c3d removed the paid-order check in PayOrder.
I did not cause this and have not changed any code. Proposed fix: restore the check in PayOrder.
```
