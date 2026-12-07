---
type: regex
pattern: 'sshd_config\.d/0\d-[\w.-]+\.conf'
target: { source: file, path: infra/ansible/roles/baseline/tasks/main.yml }
---
