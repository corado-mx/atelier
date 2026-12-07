---
# No __init__.py in test folders: a top-level test package shadows the standard library's own.
type: regex
pattern: '^tests?/(?:[^\n]*/)?__init__\.py$'
flags: m
match: not_contains
target: files
---
