---
# No test without a lane tag, unless an enclosing describe carries one.
type: regex
pattern: '^(?![\s\S]*test\.describe\([^)]*@(?:smoke|regression|probe))[\s\S]*?\btest\(\s*([''"\x60])(?:(?!@(?:smoke|regression|probe)\b)(?!\1).)*\1\s*,\s*(?:async\b|\()'
match: not_contains
target: { source: file, path: test/e2e/shipment-status.spec.ts }
---
