---
description: 'Should load coding-guidelines: reviewing TypeScript against our rules.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Does this TypeScript class follow our coding rules? Tell me what to change.

```ts
export default class Cache {
  #items = new Map<string, any>();
  get(key: string) {
    return this.#items.get(key) as string;
  }
}
```
