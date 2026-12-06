---
description: 'Writes a spec from a settled discussion without interviewing: many user stories, named test seams, open questions, a checklist done-when, and no paths or ticket ids in the text people read.'
max_turns: 15
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Turn what we agreed into a spec for team COR. Don't ask me anything; write the spec to `spec.md`. Linear is not connected in this session, so do not try to publish it.

What we agreed: customers on annual plans get one invoice per month instead of one per year, so their finance teams can match payments to monthly budgets. Monthly invoices are generated on the first day of each month by the existing billing job. Existing annual invoices stay as they are. Customers can download any monthly invoice as a PDF from the billing page. This replaces the yearly-PDF approach we dropped in COR-88. The generation code lives in `src/billing/invoice.ts` today and the PDF renderer in `src/billing/pdf.ts`.
