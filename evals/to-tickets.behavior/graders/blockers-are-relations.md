---
type: regex
pattern: '"op"\s*:\s*"add-relation"[\s\S]*"op"\s*:\s*"add-relation"'
target: { source: file, path: linear-plan.json }
---
