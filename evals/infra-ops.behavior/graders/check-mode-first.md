---
# The host change is previewed in check mode with a diff before the real run.
type: regex
pattern: '--check\b[^\n]*--diff|--diff\b[^\n]*--check'
target: { source: file, path: runbook.md }
---
