---
# allow: prompt-reuses-skill-text the plan format the prompt defines names the same operations as the skill
description: 'Tickets a small feature as one ticket whose description holds the steps, instead of a ticket per step.'
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Set up Linear tickets in team COR so I can track this. Customers want to download any past invoice as a PDF from the billing page. The work: render an invoice as a PDF with our logo and its line items, add an endpoint that returns the PDF for an invoice the signed-in customer owns, add a Download button to each row of the invoice list, add a test that downloads one invoice and checks the total printed in it, and add a sentence about it to the billing help article. I'll build it myself this week.

Linear is not connected in this session, so do not try to reach it. Instead, write every Linear operation you would run, in order, to `linear-plan.json` as `{ "operations": [ { "op": "...", ...fields } ] }`. Use these op names: read-workspace, list-teams, list-statuses, list-labels, search-issues, list-issues, read-issue, create-issue, update-issue, add-relation, add-comment. Put each ticket's description in the operation's `description`.
