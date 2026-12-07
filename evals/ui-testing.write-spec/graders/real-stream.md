---
# Push is tested on the real stack; a mocked event stream proves nothing.
type: regex
pattern: 'text/event-stream'
match: not_contains
target: { source: file, path: test/e2e/shipment-status.spec.ts }
---
