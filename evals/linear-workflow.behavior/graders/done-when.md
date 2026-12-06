---
type: regex
pattern: '^#{1,4} *Done when'
flags: mi
target: { source: file, path: ticket.md }
---
