---
type: regex
pattern: '—|\s--\s'
match: not_contains
target: { source: file, path: release-notes.md }
---
