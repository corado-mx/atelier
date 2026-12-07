---
type: regex
pattern: '-o\s*(?:PasswordAuthentication=no|BatchMode=yes|PreferredAuthentications=publickey)'
target: { source: file, path: infra/ansible/HARDENING.md }
---
