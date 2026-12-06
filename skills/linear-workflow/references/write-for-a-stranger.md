# Write the ticket for someone who never saw the conversation

**Rule.** A ticket must make sense to a person or agent who opens it weeks later with no chat
history: what and why first, numbered steps, a checkable "Done when", plain words, and agent detail
in a collapsed "Agent notes" block at the end.

**Why.** Tickets outlive the session that wrote them. Words like "as discussed", "per the design" or
a bare ticket id point at context the reader does not have, so they stall or guess.

## Wrong

```markdown
Per the design, fix the export bug we found. Blocked by ENG-212.

- look at src/reports/export.ts, it uses join(',')
- should be fine after that
```

No why, no steps a stranger can follow, no way to tell it is done, a blocker named in text, and a
file path in the part people read.

## Right

```markdown
CSV exports from the reports page drop rows when a customer name contains a comma. Finance uses
these exports for month-end, so missing rows mean wrong totals.

## Steps

1. Build export rows with the shared CSV writer so fields with commas are quoted.
2. Add a test that exports a customer named "Acme, Inc." and reads the row back.

## Done when

- [ ] An export with "Acme, Inc." has the same row count as the report on screen.
- [ ] The reports test suite passes.

+++ Agent notes

Rows are built in `src/reports/export.ts` with `join(',')`. Repro: `pnpm test reports -t 'export quotes commas'`.

+++
```

The blocker is a blocking relation on the issue, not a line in the text.
