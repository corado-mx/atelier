---
# The array prop reaches its empty state: a story sets rooms to an empty list.
type: regex
pattern: '\brooms\s*:\s*\[\s*\]'
target: { source: file, path: src/components/guest-row.stories.tsx }
---
