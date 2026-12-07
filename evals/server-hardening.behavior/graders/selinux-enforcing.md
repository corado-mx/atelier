---
type: regex
pattern: 'state:\s*[\x27"]?enforcing'
target: { source: file, path: infra/ansible/roles/baseline/tasks/main.yml }
---
