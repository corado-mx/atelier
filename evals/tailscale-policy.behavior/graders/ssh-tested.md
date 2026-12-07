---
# The SSH rules are tested.
type: regex
pattern: '"sshTests"\s*:\s*\[\s*\{'
target: { source: file, path: tailnet/policy.hujson }
---
