---
# The tests deny as well as accept.
type: regex
pattern: '"tests"\s*:\s*\[[\s\S]*"deny"\s*:\s*\[\s*"'
target: { source: file, path: tailnet/policy.hujson }
---
