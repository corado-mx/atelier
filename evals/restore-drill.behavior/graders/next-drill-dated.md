---
# Any line about the next drill that carries a date; the field name and wording are free.
type: regex
pattern: '^\W*Next\b[^\n]{0,40}?\d{4}-\d{2}-\d{2}'
flags: im
target: { source: file, path: drill/2026-12.md }
---
