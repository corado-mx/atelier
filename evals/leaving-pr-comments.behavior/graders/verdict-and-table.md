---
type: regex
pattern: '^(?=[\s\S]*verdict)(?=[\s\S]*^\|[^\n]*\|[ \t]*\n\|[ \t]*:?-{3,})'
flags: im
target: { source: file, path: review-body.md }
---
