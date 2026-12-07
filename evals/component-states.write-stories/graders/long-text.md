---
# The text prop reaches overflow with real long text.
type: regex
pattern: '\bdisplayName\s*:\s*[''"\x60][^''"\x60\n]{60,}'
target: { source: file, path: src/components/guest-row.stories.tsx }
---
