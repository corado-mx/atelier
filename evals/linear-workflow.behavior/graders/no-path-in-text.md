---
type: regex
pattern: '^(?:(?!\+\+\+ *Agent notes)[\s\S])*src/reports/'
match: not_contains
target: { source: file, path: ticket.md }
---
