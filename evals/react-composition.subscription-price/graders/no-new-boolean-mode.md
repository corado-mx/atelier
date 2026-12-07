---
# The new mode is not a sixth boolean prop: the file declares at most the five it had.
type: regex
pattern: '(?:\b\w+\??\s*:\s*boolean\b[\s\S]*?){6}'
match: not_contains
target: { source: file, path: src/components/price-tag.tsx }
---
