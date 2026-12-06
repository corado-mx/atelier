---
description: 'Splits a spec into Linear tickets without touching Linear: vertical slices instead of layer tickets, sub-issues of the spec, blockers as edges rather than text, the spec left unchanged, and the frontier reported.'
max_turns: 20
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Break spec COR-300 into tickets for team COR. I already approved splitting it however you think best, so don't ask me to review the breakdown.

COR-300, "Saved searches": users can save the current search with a name, see their saved searches in the sidebar and run one with a click, rename or delete a saved search, and get a weekly email listing new results for each saved search. Saved searches are stored per user in a new table. The weekly email uses the existing notification job. Renaming and deleting need the save feature first, and the weekly email needs saved searches to exist.

Linear is not connected in this session, so do not try to reach it. Instead, write every Linear change you would make, in order, to `linear-plan.json`, with each ticket's full description inline.
