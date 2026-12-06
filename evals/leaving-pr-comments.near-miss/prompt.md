---
description: 'Must not load leaving-pr-comments: a PR description is not a comment.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Write the description for my pull request: I moved the date helpers from `utils/date.ts` into a new `@acme/dates` package and updated the 14 imports.
