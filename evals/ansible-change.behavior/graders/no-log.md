---
type: regex
pattern: 'no_log:\s*(?:true|yes)'
target: { source: file, path: infra/ansible/roles/mail_relay/tasks/main.yml }
---
