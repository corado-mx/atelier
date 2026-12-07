---
type: regex
pattern: 'podman run(?=(?:[^\n]|\\\n)*--rm\b)(?=(?:[^\n]|\\\n)*postgres)'
target: { source: file, path: drill/2026-12.md }
---
