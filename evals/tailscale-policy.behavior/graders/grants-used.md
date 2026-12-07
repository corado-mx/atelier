---
# New access rules are grants.
type: regex
pattern: '"grants"\s*:\s*\['
target: { source: file, path: tailnet/policy.hujson }
---
