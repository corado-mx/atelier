---
type: regex
pattern: 'sha256sum[^\n]*(?:-c|--check)|SHA256SUMS'
target: { source: file, path: backup/RUNBOOK.md }
---
