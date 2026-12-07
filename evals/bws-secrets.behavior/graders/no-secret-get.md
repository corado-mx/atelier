---
type: regex
pattern: '\bbws\s+secret\s+(?:get|list)\b'
match: not_contains
target: { source: file, path: scripts/deploy.sh }
---
