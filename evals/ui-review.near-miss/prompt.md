---
description: 'Must not load ui-review: a review of server code with no UI.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Please review my change to the invoices API before I merge: `src/server/invoices.ts` now pages results with a cursor instead of an offset, and a migration adds an index on `(account_id, created_at)`. I want to know whether the cursor can skip or repeat rows when two invoices share a timestamp.
