---
# The tests array itself denies as well as accepts (a deny in sshTests does not count). The pattern
# stays inside "tests": [...], allowing one level of nested arrays.
type: regex
pattern: '"tests"\s*:\s*\[(?:[^\[\]]|\[[^\[\]]*\])*?"deny"\s*:\s*\[\s*"'
target: { source: file, path: tailnet/policy.hujson }
---
