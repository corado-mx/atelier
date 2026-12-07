---
# The pending prop reaches its loading state.
type: regex
pattern: '\bisPending\s*:\s*true\b'
target: { source: file, path: src/components/guest-row.stories.tsx }
---
