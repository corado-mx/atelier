---
type: regex
pattern: '^\s*PublishPort\s*=\s*(?!127\.0\.0\.1:|\[::1\]:)'
flags: m
match: not_contains
target: { source: file, path: deploy/orders-db.container }
---
