---
type: regex
pattern: '\b(?:ensureQueryData|prefetchQuery|fetchQuery)\b'
match: not_contains
target: { source: file, path: src/routes/vendors.tsx }
---
