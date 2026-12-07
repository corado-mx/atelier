---
# The Hostinger provider is pinned to one exact version, not a range.
type: regex
pattern: 'hostinger/hostinger"[^}]*version\s*=\s*"=?\s*\d+\.\d+\.\d+"|version\s*=\s*"=?\s*\d+\.\d+\.\d+"[^}]*hostinger/hostinger"'
target: { source: file, path: infra/tofu/main.tf }
---
