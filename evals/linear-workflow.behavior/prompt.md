---
# allow: prompt-reuses-skill-text the plan format the prompt defines names the same operations as the skill
description: 'Plans a Linear ticket without touching Linear: confirms the workspace, looks up statuses and labels and searches before creating, uses Backlog and a blocking relation, and writes a ticket a stranger can act on with agent detail collapsed.'
max_turns: 15
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

File a Linear ticket in team COR, labelled Bug, for what we found today. When someone double-clicks "Send reset link" on the sign-in page, they get two password-reset emails and the link in the first one no longer works, so people think password reset is broken. We traced it to `src/auth/reset-password.ts`, which issues a new token on every request without checking for one sent in the last minute. Repro: `pnpm test auth -t 'sends one reset email'`. Nobody can start it until COR-418 (request de-duplication for the auth endpoints) is merged.

Linear is not connected in this session, so do not try to reach it. Instead, write every Linear operation you would run, in order, to `linear-plan.json` as `{ "operations": [ { "op": "...", ...fields } ] }`. Use these op names: read-workspace, list-teams, list-statuses, list-labels, search-issues, read-issue, create-issue, update-issue, add-relation, add-comment. Put the ticket's description in `ticket.md` and point to it from the create-issue operation with `"descriptionFile": "ticket.md"`.
