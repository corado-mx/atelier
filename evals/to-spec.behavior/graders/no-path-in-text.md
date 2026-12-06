---
type: regex
pattern: '^(?:(?!\+\+\+ ?Agent notes)[\s\S])*src/billing/'
match: not_contains
target: { source: file, path: spec.md }
---
