---
type: regex
pattern: '^\s*AutoUpdate\s*='
flags: m
match: not_contains
target: { source: file, path: deploy/orders-db.container }
---
