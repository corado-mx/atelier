---
# The live test proves the list was not fetched again.
type: regex
pattern: '\.on\(\s*[''"]request(?:finished)?[''"]'
target: { source: file, path: test/e2e/shipment-status.spec.ts }
---
