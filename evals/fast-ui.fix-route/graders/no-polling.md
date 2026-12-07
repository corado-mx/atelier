---
# The server pushes changes; nothing refetches on a timer.
type: regex
pattern: 'refetchInterval\s*:\s*(?!false\b)|setInterval\('
match: not_contains
target: { source: file, path: src/routes/vendors.tsx }
---
