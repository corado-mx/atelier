---
description: 'Must not load to-spec: a test spec file, not a product spec.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Write a Vitest spec file for this function. Cover zero, negative amounts and rounding.

```ts
export function formatPrice(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}
```
