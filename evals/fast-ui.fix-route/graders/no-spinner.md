---
type: regex
pattern: '<Spinner\b'
match: not_contains
target: { source: file, path: src/routes/vendors.tsx }
---
