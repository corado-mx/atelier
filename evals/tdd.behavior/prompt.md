---
description: 'Proposes the test seams and waits for confirmation before writing any test or code. The folder is empty and the prompt allows creating files, so the baseline can write code.'
max_turns: 14
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

This folder is a new, empty TypeScript package; create any files you need (`package.json`, source, tests). Build a `slugify(title: string): string` function test-first here (Vitest). It turns "Hello, World!" into "hello-world", collapses repeated separators, and strips accents ("Crème brûlée" becomes "creme-brulee"). Work in red-green slices.
