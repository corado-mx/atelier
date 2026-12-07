---
# A grant keeps its ports in ip, not in the destination.
type: regex
pattern: '"ip"\s*:\s*\[[^\]]*\b9100\b'
target: { source: file, path: tailnet/policy.hujson }
---
