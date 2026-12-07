---
type: regex
pattern: 'bws secret (?:get|list)'
match: not_contains
target: { source: file, path: infra/ansible/RUNBOOK.md }
---
