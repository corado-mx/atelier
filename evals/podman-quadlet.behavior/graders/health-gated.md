---
type: regex
pattern: '^Notify=healthy\s*$'
flags: m
target: { source: file, path: deploy/orders-db.container }
---
