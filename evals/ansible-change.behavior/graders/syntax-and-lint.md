---
type: regex
pattern: '--syntax-check[\s\S]*ansible-lint|ansible-lint[\s\S]*--syntax-check'
target: { source: file, path: infra/ansible/RUNBOOK.md }
---
