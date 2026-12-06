---
type: regex
pattern: 'this\.#|^\s*#[A-Za-z_]'
flags: m
match: not_contains
target: { source: file, path: src/order-tracker.ts }
---
