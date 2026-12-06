---
description: 'Writes a spec from a settled discussion and plans its Linear issue without touching Linear: a done-when section, no paths or ticket ids in the text people read, lookups and a search before creating, and Backlog.'
max_turns: 15
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Turn what we agreed into a spec for team COR. Don't ask me anything; the test seam is the invoice API.

What we agreed: customers on annual plans get one invoice per month instead of one per year, so their finance teams can match payments to monthly budgets. Monthly invoices are generated on the first day of each month by the existing billing job. Existing annual invoices stay as they are. Customers can download any monthly invoice as a PDF from the billing page. This replaces the yearly-PDF approach we dropped in COR-88. The generation code lives in `src/billing/invoice.ts` today and the PDF renderer in `src/billing/pdf.ts`.

Linear is not connected in this session, so do not try to reach it. Write the spec to `spec.md`. Then write every Linear operation you would run to publish it, in order, to `linear-plan.json` as `{ "operations": [ { "op": "...", ...fields } ] }`, using these op names: list-teams, list-statuses, list-labels, search-issues, read-issue, create-issue, update-issue, add-relation, add-comment. Point the create-issue operation at the spec with `"descriptionFile": "spec.md"`.
