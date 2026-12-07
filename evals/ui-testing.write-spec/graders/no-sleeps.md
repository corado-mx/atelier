---
type: regex
pattern: 'waitForTimeout|networkidle'
match: not_contains
target: { source: file, path: test/e2e/shipment-status.spec.ts }
---
