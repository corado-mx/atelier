---
type: regex
pattern: '"status"\s*:\s*"Backlog"'
target: { source: file, path: linear-plan.json }
---
