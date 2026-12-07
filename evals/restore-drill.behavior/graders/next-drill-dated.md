---
# check-drill.mjs reads this line.
type: regex
pattern: '^\W*Next drill\W*\d{4}-\d{2}-\d{2}'
flags: m
target: { source: file, path: drill/2026-12.md }
---
