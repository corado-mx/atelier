---
type: regex
pattern: '^[\s\S]{500,}'
match: not_contains
target: { source: file, path: pr-body.md }
---
