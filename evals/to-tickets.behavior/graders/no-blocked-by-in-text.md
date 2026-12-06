---
type: regex
pattern: '"description"\s*:\s*"(?:[^"\\]|\\.)*?[Bb]locked by'
match: not_contains
target: { source: file, path: linear-plan.json }
---
