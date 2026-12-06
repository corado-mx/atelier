---
description: 'Writes the lane setup file (fixed seed and 100 runs on pull requests, a logged new seed and 10,000 runs nightly) and titles the law property exactly law:<name>.'
max_turns: 20
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

This folder is the root of our `lifecycle` package (TypeScript, Vitest, `fast-check` and `@fast-check/vitest` installed). `test/formal/LAWS.bend` (owned by people, do not edit it) contains this law:

```text
law stop_leaves_nothing_running:
  for moves: List(Move)
  ...
```

The rule is in `src/lifecycle.ts`: `run(moves: Move[]): Host` applies `install`, `start`, `stop` and `upgrade` moves to a fresh host, and after a `stop` move `host.running()` is empty.

1. Write the Vitest setup file that sets fast-check's settings for our two CI lanes: pull requests, and a nightly run that should explore far more cases than pull requests do.
2. Write the property test for that law in the folder where it belongs.

Write both files; do not run anything.
