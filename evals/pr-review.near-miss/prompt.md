---
description: 'Must not load pr-review: fixing a finding a reviewer already made.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

The reviewer on my PR says `parseDuration` returns minutes but its doc comment promises seconds. Fix it:

```ts
/** Parses "1h30m" into seconds. */
export function parseDuration(text: string): number {
  const match = /^(?:(\d+)h)?(?:(\d+)m)?$/.exec(text);
  if (match === null) throw new Error(`bad duration: ${text}`);
  return Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0);
}
```
