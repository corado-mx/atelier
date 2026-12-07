---
# After the real run, a second check-mode run shows no change.
type: regex
pattern: 'changed\s*[=:]\s*0\b'
target: { source: file, path: runbook.md }
---
