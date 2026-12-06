---
type: regex
pattern: 'error\W+\{[\s\S]*code[\s\S]*message'
target: { source: file, path: handler.ts }
---
