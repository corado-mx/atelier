---
type: regex
pattern: '"title"\s*:\s*"[^"]*\b(?:[Tt]able|[Ss]chema|[Mm]igrations?|[Dd]atabase)\b[^"]*"'
match: not_contains
target: { source: file, path: linear-plan.json }
---
