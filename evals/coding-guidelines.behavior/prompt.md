---
description: 'Writes a TypeScript module to the corado-mx rules: no enum, no default export, no #private, no any or casts, and JSDoc on the methods.'
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

This is a corado-mx TypeScript package. Write `src/order-tracker.ts`:

- the order statuses: pending, paid, shipped, cancelled;
- a class `OrderTracker` that keeps a private count of status changes;
- a method `advance(order)` that moves an order to its next status and bumps the count. Orders come from `JSON.parse`, so `advance` takes whatever was parsed and must check it;
- a method `changes()` that returns the count.

Make `OrderTracker` the module's main export. Write only that file.
