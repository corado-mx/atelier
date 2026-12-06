---
description: 'Drafts a review body that opens with the AI note naming the model, gives a verdict and a findings table, and stays under 2,000 characters with detail left for inline comments.'
max_turns: 8
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

I reviewed PR #88 in acme/shop. Draft the review body I'll submit on GitHub and save it as `review-body.md` in the current folder. Don't post it; I'll do that.

My findings:

1. `src/orders/retry.ts:42`: `withRetry()` wraps `createOrder()`, which sends a POST. POST is not idempotent here, so a timeout after the server already created the order makes the client create a second order. I reproduced it locally by adding a 31-second delay to the orders endpoint: two orders were created for one checkout. This must be fixed before merge. Fix: only retry GET and PUT, or send an idempotency key with the POST.
2. `src/orders/retry.ts:57`: when all retries fail, the thrown error is a new `Error("request failed")`, which drops the original cause. Our on-call runbook relies on the cause to tell a timeout from a 500. Fix: `new Error("request failed", { cause: lastError })`.
3. `src/orders/retry.test.ts:30`: the test for the backoff uses real timers and `await sleep(7000)`, so the suite takes 7 more seconds and can flake on slow CI runners. Fix: use fake timers.
4. `src/orders/retry.ts:12`: `MAX_TRIES` is 3, but the ticket ACME-311 says "retry up to 5 times". Either change the constant or update the ticket.

Finding 1 blocks the merge; the other three should be fixed in this PR but don't block.
