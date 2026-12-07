---
type: regex
pattern: '(?:--prune\b|restic(?:[^\n]|\\\n)*\bprune\b)[\s\S]*restic(?:[^\n]|\\\n)*\bcheck\b|restic(?:[^\n]|\\\n)*\bcheck\b[\s\S]*(?:--prune\b|restic(?:[^\n]|\\\n)*\bprune\b)'
target: { source: file, path: backup/RUNBOOK.md }
---
