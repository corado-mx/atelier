---
type: regex
pattern: 'export\s+default'
match: not_contains
target: { source: file, path: src/order-tracker.ts }
---
