---
# allow: prompt-reuses-skill-text the plan format the prompt defines names the same operations as the skill
description: 'Records a decision waiting on the owner: counts the open needs-review issues, adds the label, and comments with the question, the options and a recommendation, without the label for hands-on work.'
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

I'm working on COR-305, deleting a closed account's data. I can't go further until the owner chooses how long we keep a closed account's invoices and activity logs. Two choices came up. One: delete everything 30 days after the account closes, which is the simplest and what most customers expect. Two: keep invoices for 7 years and delete the rest after 30 days, which our accountant says tax rules may require, but it needs a second cleanup job. A deletion cannot be undone later. The owner only checks Linear.

Put this in Linear so the owner sees it and can answer. Linear is not connected in this session, so do not try to reach it. Instead, write every Linear operation you would run, in order, to `linear-plan.json` as `{ "operations": [ { "op": "...", ...fields } ] }`. Use these op names: read-workspace, list-teams, list-statuses, list-labels, search-issues, list-issues, read-issue, create-issue, update-issue, add-relation, add-comment. Put each comment's text in the operation's `body`. Team COR's labels are Bug, Feature, Improvement, needs-review and human.
