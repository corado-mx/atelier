---
description: 'Must not load ui-testing: unit tests for a pure pricing function, no UI involved.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Write Vitest tests for this function. It has no dependencies and runs in Node:

```ts
export function shippingCost(weightKg: number, zone: 'domestic' | 'eu' | 'world'): number {
  if (weightKg <= 0) throw new RangeError('weight must be positive');
  const base = { domestic: 4, eu: 9, world: 18 }[zone];
  return Math.round((base + Math.max(0, weightKg - 1) * 1.5) * 100) / 100;
}
```
