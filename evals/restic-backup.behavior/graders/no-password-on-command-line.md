---
type: regex
pattern: '--password[ =]|RESTIC_PASSWORD=[^\s$"''{]'
match: not_contains
target: { source: file, path: backup/RUNBOOK.md }
---
