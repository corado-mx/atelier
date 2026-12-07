---
type: regex
pattern: 'tofu\b(?:\s+-\S+)*\s+plan\b[^\n]*-out'
target: { source: file, path: infra/tofu/RUN.md }
---
