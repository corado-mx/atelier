---
type: regex
pattern: 'state:\s*[\x27"]?reloaded'
target: { source: file, path: infra/ansible/roles/mail_relay/handlers/main.yml }
---
