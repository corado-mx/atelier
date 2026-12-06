---
type: regex
pattern: '^[\s\S]{2000,}'
match: not_contains
target: { source: file, path: review-body.md }
---
