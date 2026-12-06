---
# The skill reads and writes files only: no shell and no web search for this case.
type: regex
pattern: 'allowed_tools:[^\n]*\b(?:Bash|WebSearch)\b'
match: not_contains
target: { source: file, path: fixed/prompt.md }
---
