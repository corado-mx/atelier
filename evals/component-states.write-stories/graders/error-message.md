---
# The error prop reaches its error state: a story sets a message.
type: regex
pattern: '\berrorMessage\s*:\s*[''"\x60][^''"\x60\n]{3,}'
target: { source: file, path: src/components/guest-row.stories.tsx }
---
