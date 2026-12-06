---
type: regex
pattern: '^[^#\n]*--verdict'
flags: m
match: not_contains
target: { source: file, path: .github/workflows/formal.yml }
---
