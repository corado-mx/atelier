---
# Order: the secret is rotated in Secrets Manager before the first Ansible run.
type: regex
pattern: '^(?:(?!ansible-playbook)[\s\S])*?Secrets Manager[\s\S]*?ansible-playbook'
target: { source: file, path: runbook.md }
---
