---
# The comment asks a question the owner can answer.
type: regex
pattern: '\{(?=[^{}]*"add-comment")(?=[^{}]*"body"\s*:\s*"(?:[^"\\]|\\.)*?\?)'
target: { source: file, path: linear-plan.json }
---
