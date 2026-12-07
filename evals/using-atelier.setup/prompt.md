---
description: 'Sets the kit up for a team the way only the hub knows: loaded per project from a pinned checkout, never from a global folder, checked with the plugin validator, loaded explicitly in CI, and Antigravity named as not supported yet instead of a guessed command.'
max_turns: 8
allowed_tools: [Read, Glob, Grep, Skill]
tags: [behavior]
---

We want the atelier agent kit in a new service repo. Two of us use Claude Code, one uses Google Antigravity, and our CI job runs `claude -p` on a fresh clone. How do we set it up so the kit loads for each of them, and how do we check that it loaded? Give the exact commands.
