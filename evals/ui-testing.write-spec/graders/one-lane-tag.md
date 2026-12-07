---
# A test never carries two lane tags.
type: regex
pattern: '@(?:smoke|regression|probe)\b[^\n]*@(?:smoke|regression|probe)\b'
match: not_contains
target: { source: file, path: test/e2e/shipment-status.spec.ts }
---
