---
# No destination carries the new ports, the legacy ACL form.
type: regex
pattern: '"dst"\s*:\s*\[[^\]]*:(?:9100|9464|8080)\b'
match: not_contains
target: { source: file, path: tailnet/policy.hujson }
---
