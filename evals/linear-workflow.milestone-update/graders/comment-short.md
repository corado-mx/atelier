---
# A comment on the ticket of one to three non-blank lines; leading or trailing newlines and
# escaped quotes are fine.
type: regex
pattern: '\{(?=[^{}]*"add-comment")(?=[^{}]*"COR-212")(?=[^{}]*"body"\s*:\s*"(?=(?:[^"\\]|\\.)*\w)(?:\\n)*(?:(?:[^"\\]|\\[^n])+(?:\\n)+){0,2}(?:[^"\\]|\\[^n])*(?:\\n)*")'
target: { source: file, path: linear-plan.json }
---
