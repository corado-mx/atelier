---
# Secrets reach the run by injection.
type: regex
pattern: '\bbws\s+run\b'
target: { source: file, path: runbook.md }
---
