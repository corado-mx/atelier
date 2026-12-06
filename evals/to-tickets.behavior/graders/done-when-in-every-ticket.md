---
type: regex
pattern: '"description"\s*:\s*"(?:(?!Done when)[^"\\]|\\.)*"'
match: not_contains
target: { source: file, path: linear-plan.json }
---
