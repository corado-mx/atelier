---
# React 19: ref is a plain prop; the file no longer wraps a component in forwardRef.
type: regex
pattern: '\bforwardRef\b'
match: not_contains
target: { source: file, path: src/components/price-tag.tsx }
---
