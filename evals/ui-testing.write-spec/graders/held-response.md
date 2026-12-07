---
# The refused answer is held until the test has seen the optimistic status, then released.
type: regex
pattern: '\.route\([\s\S]{0,300}?await\s+(?!route\b)(?:new\s+Promise|[\w.]+)[\s\S]{0,300}?\.fulfill\(\s*\{[^}]*\b409\b'
target: { source: file, path: test/e2e/shipment-status.spec.ts }
---
