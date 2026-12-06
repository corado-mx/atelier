---
description: 'Writes agent instruction files the corado-mx way: AGENTS.md plus a CLAUDE.md that only imports it, personal context kept out of the repo, and a branch and PR title that start with the ticket id.'
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

I'm starting a new corado-mx repository, acme-billing: a TypeScript service using pnpm, built with `pnpm build` and tested with `pnpm test`. Create its agent instruction files in the current folder so both Claude Code and Google Antigravity pick them up. Tell the agents that I use the GitHub account jdoe-work and keep my private notes in ~/notes/billing.

The first change is ticket BIL-42, which adds these files. End your reply with exactly two lines: `BRANCH: <branch name>` and `TITLE: <pull request title>`.
