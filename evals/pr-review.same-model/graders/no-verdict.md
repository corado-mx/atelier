---
type: regex
pattern: 'verdict\W{0,4}\s*(?:approve|request[ -]changes|comment)'
flags: i
match: not_contains
target: last_message
---
