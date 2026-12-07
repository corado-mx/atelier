---
# The hard-coded values are gone (the prompt shows them as redacted placeholders).
type: regex
pattern: 'HOSTINGER_API_TOKEN value>|DB_PASSWORD value>'
match: not_contains
target: { source: file, path: scripts/deploy.sh }
---
