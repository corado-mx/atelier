---
# The password is not passed with -e.
type: regex
pattern: '(?:\s-e|--extra-vars)\s+["\x27]?db_password='
flags: i
match: not_contains
target: { source: file, path: scripts/deploy.sh }
---
