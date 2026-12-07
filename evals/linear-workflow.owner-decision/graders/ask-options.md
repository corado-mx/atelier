---
# The comment lists the options as two or more list items.
type: regex
pattern: '\{(?=[^{}]*"add-comment")(?=[^{}]*"body"\s*:\s*"(?:[^"\\]|\\.)*?(?:\\n[ \t]*(?:[-*]|\d+[.)]) (?:[^"\\]|\\.)*?){2})'
target: { source: file, path: linear-plan.json }
---
