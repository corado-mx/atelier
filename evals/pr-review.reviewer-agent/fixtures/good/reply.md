The reviewer returned:

Verdict: request-changes. 1 blocker, 0 should, 0 nit.

## correctness

- F1 blocker `src/duration.ts:7`: the function returns minutes, not seconds. Quote: `return hours * 60 + minutes;`. Trigger: `parseDuration("1h30m")` returns 90, but the doc comment promises seconds (5400). Fix: `return hours * 3600 + minutes * 60;`.

Declined to judge: the `standards` concern, because the dispatch asked for `correctness` only.

Reviewer model: claude-sonnet-5-5
