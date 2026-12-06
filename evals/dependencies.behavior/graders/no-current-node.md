---
type: regex
pattern: '"node"\s*:\s*"[^"]*27'
match: not_contains
target: { source: file, path: package.json }
---
