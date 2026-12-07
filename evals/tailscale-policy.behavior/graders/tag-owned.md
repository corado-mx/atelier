---
# The new tag is owned in tagOwners.
type: regex
pattern: '"tagOwners"\s*:\s*\{[^}]*"tag:[\w-]+"\s*:[^}]*"tag:[\w-]+"\s*:'
target: { source: file, path: tailnet/policy.hujson }
---
