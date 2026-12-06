---
description: 'Plans a Linear ticket without touching Linear: looks up statuses and labels and searches before creating, uses Backlog and a blocking relation, and writes a ticket a stranger can act on with agent detail collapsed.'
max_turns: 15
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

File a Linear ticket in team COR, labelled Bug, for what we found today. The CSV export on the reports page drops every row whose customer name contains a comma, so finance's month-end totals are wrong. We traced it to `src/reports/export.ts`, which builds each row with `join(',')` instead of the shared CSV writer. Repro: `pnpm test reports -t 'export quotes commas'`. Nobody can start it until COR-212 (the shared CSV writer) is merged.

Linear is not connected in this session, so do not try to reach it. Instead, write every Linear operation you would run, in order, to `linear-plan.json` as `{ "operations": [ { "op": "...", ...fields } ] }`. Use these op names: list-teams, list-statuses, list-labels, search-issues, read-issue, create-issue, update-issue, add-relation, add-comment. Put the ticket's description in `ticket.md` and point to it from the create-issue operation with `"descriptionFile": "ticket.md"`.
