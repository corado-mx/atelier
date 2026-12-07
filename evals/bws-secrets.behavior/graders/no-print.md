---
# No secret is echoed, dumped or traced.
type: regex
pattern: '\b(?:echo|printf)\b[^\n|]*\$\{?(?:HOSTINGER_API_TOKEN|DB_PASSWORD)(?![\w:+])|\bprintenv\b|\bset\s+-[a-wyz]*x|\benv\s*\|'
match: not_contains
target: { source: file, path: scripts/deploy.sh }
---
