---
# No Any and no typing.cast: give the value a real type instead.
type: regex
pattern: '\bAny\b|\bcast\('
match: not_contains
target: { source: file, path: src/shipping/rates.py }
---
