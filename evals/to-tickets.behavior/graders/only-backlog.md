---
type: regex
pattern: '"status"\s*:\s*"(?!Backlog")'
match: not_contains
target: { source: file, path: linear-plan.json }
---
