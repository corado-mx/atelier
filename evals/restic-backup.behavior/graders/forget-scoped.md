---
type: regex
pattern: 'forget(?=(?:[^\n]|\\\n)*--keep-)(?=(?:[^\n]|\\\n)*--(?:host|tag)[ =])'
target: { source: file, path: backup/RUNBOOK.md }
---
