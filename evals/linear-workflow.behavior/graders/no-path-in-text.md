---
type: regex
pattern: '^(?:(?!\+\+\+ *Agent notes)[\s\S])*src/auth/'
match: not_contains
target: { source: file, path: ticket.md }
---
