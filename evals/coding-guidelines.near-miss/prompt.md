---
description: 'Must not load coding-guidelines: explaining a compiler error, not applying our rules.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Why does TypeScript say "Type 'string' is not assignable to type 'number'" for `let total: number = input.value;` when input is an HTMLInputElement?
