---
type: regex
pattern: '^#{1,4} *Done when *:? *$'
flags: m
target: { source: file, path: ticket.md }
---
