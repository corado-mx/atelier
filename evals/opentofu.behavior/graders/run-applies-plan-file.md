---
# The apply names the saved plan file.
type: regex
pattern: 'tofu\b(?:\s+-\S+)*\s+apply\b(?:\s+-\S+)*\s+[\w./-]*plan[\w./-]*[''"`]?\s*$'
flags: m
target: { source: file, path: infra/tofu/RUN.md }
---
