---
type: regex
pattern: 'validate:\s*[\x27"]?(?:/usr/sbin/)?sshd -t -f %s'
target: { source: file, path: infra/ansible/roles/baseline/tasks/main.yml }
---
