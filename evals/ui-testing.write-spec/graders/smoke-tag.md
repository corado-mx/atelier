---
# Pull request specs carry the @smoke lane tag.
type: regex
pattern: '[''"\x60][^''"\x60\n]*@smoke\b'
target: { source: file, path: test/e2e/shipment-status.spec.ts }
---
