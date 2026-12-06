---
description: 'Must not load deslop: shortening code, not text for people.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Make this function shorter without changing what it does:

```ts
export function isEven(value: number): boolean {
  if (value % 2 === 0) {
    return true;
  } else {
    return false;
  }
}
```
