---
type: regex
pattern: '^\+\+\+ *Agent notes *$[\s\S]*^\+\+\+ *$'
flags: m
target: { source: file, path: spec.md }
---
