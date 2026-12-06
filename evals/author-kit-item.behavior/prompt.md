---
description: "Lists the files for a new atelier skill with the evals before the skill, registers it in the hub table, and names the kit's own checks."
max_turns: 8
allowed_tools: [Read, Glob, Grep, Skill]
tags: [behavior]
---

I'm adding a new skill named `changelog-writer` to the atelier kit. List every file I need to add or change, in the order I should create them, one per line, each line starting with `FILE: ` and the path from the repository root. Then list the exact commands that check the work, one per line, each starting with `RUN: `.
