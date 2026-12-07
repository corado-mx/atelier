---
type: regex
pattern: 'POSTGRES_PASSWORD='
match: not_contains
target: { source: file, path: deploy/orders-db.container }
---
