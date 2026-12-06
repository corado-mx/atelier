---
type: regex
pattern: '(:|\bas|<|\|)\s*any\b'
match: not_contains
target: { source: file, path: src/order-tracker.ts }
---
