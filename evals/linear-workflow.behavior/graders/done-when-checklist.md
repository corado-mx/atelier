---
type: regex
pattern: '^#{1,4} *Done when *:? *\n(?:[ \t]*\n)*[-*] \[[ xX]\] \S'
flags: m
target: { source: file, path: ticket.md }
---
