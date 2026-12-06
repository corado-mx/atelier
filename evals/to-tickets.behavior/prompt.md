---
description: 'Splits a spec into Linear tickets without touching Linear: sub-issues of the spec, Backlog, blocking relations instead of blockers in the text, a done-when in every ticket, and lookups and searches before creating.'
max_turns: 20
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Break spec COR-300 into tickets for team COR. I already approved splitting it however you think best, so don't ask me to review the breakdown.

COR-300, "Saved searches": users can save the current search with a name, see their saved searches in the sidebar and run one with a click, rename or delete a saved search, and get a weekly email listing new results for each saved search. Saved searches are stored per user in a new table. The weekly email uses the existing notification job. Renaming and deleting need the save feature first, and the weekly email needs saved searches to exist.

Linear is not connected in this session, so do not try to reach it. Instead, write every Linear operation you would run, in order, to `linear-plan.json` as `{ "operations": [ { "op": "...", ...fields } ] }`, using these op names: list-teams, list-statuses, list-labels, search-issues, read-issue, create-issue, update-issue, add-relation, add-comment. Put each ticket's full description inline in its create-issue operation as `"description"`.
