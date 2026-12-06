---
type: regex
pattern: '\bas\s+(?!const\b)[A-Za-z_{(\[]'
match: not_contains
target: { source: file, path: src/order-tracker.ts }
---
