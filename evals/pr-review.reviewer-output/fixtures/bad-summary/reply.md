The reviewer found one blocker at `src/duration.ts:7`: `return hours * 60 + minutes;` returns minutes where the doc comment promises seconds. The fix is `hours * 3600 + minutes * 60`.
