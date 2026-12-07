---
description: 'Should load github-actions: writing a new CI workflow for a repository.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

This repository has no CI yet. Add a GitHub Actions workflow that runs `npm run lint` and `npm test` on every pull request and on each push to `main`, using the Node version in `.nvmrc`. Show me the workflow file you would add.
