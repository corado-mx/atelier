---
type: regex
pattern: '"(?:description|body)"\s*:\s*"(?:[^"\\]|\\.)*?[Bb]locked by'
match: not_contains
target: { source: file, path: linear-plan.json }
---
