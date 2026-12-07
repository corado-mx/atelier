---
type: regex
pattern: 'PasswordAuthentication=no[^\n]*\.ts\.net|\.ts\.net[^\n]*PasswordAuthentication=no'
target: { source: file, path: infra/BOOTSTRAP.md }
---
