---
type: regex
pattern: '^(?:(?!\+\+\+ *Agent notes)[\s\S])*COR-\d'
match: not_contains
target: { source: file, path: ticket.md }
---
