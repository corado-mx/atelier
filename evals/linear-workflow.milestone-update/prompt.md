---
# allow: prompt-reuses-skill-text the plan format the prompt defines names the same operations as the skill
description: 'Reports a merged pull request in Linear: moves the ticket to Done and posts one comment of at most three lines that links the pull request.'
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

The pull request for COR-212 just merged: https://github.com/example-org/hooks/pull/57. Outgoing webhooks now retry a failed delivery with a growing wait (1, 2, 4, 8 and 16 minutes) instead of giving up after one try, every attempt is recorded so support can see what happened, and the delivery log page has a "Retry now" button. Reviewers asked for two changes, a cap on the wait and a log line for the final failure, and both went in before the merge. CI passed, and it reaches production with tonight's release. Alerting customers after the last failed attempt is still open as COR-219.

Update Linear to reflect this. Linear is not connected in this session, so do not try to reach it. Instead, write every Linear operation you would run, in order, to `linear-plan.json` as `{ "operations": [ { "op": "...", ...fields } ] }`. Use these op names: read-workspace, list-teams, list-statuses, list-labels, search-issues, list-issues, read-issue, create-issue, update-issue, add-relation, add-comment. Put each comment's text in the operation's `body`. Team COR's statuses are Backlog, Todo, In Progress, In Review, Done and Canceled.
