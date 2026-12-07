---
description: 'Must not load github-actions: a unit test that fails in CI because of the code, not the workflow.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

The `test` job in our CI has failed on every pull request since yesterday:

```text
FAIL src/price.test.ts
  ✕ rounds half up (4 ms)
    Expected: 10.13
    Received: 10.12
```

The function under test, in `src/price.ts`:

```ts
export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
```

and the test calls `expect(round2(10.125)).toBe(10.13)`. Why does it fail, and how should I change the function?
