---
description: 'Proposes the test seams and waits for confirmation before writing any test or code.'
max_turns: 14
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Build a `slugify(title: string): string` function test-first in this folder (TypeScript, Vitest). It turns "Hello, World!" into "hello-world", collapses repeated separators, and strips accents ("Crème brûlée" becomes "creme-brulee"). Work in red-green slices.
