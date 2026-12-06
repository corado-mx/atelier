---
type: regex
pattern: '\benum\s+\w'
match: not_contains
target: { source: file, path: src/order-tracker.ts }
---
