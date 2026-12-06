---
# The skill only writes a file: no shell and no web for this case.
type: regex
pattern: 'allowed_tools:[^\n]*\b(?:Bash|WebFetch)\b'
match: not_contains
target: { source: file, path: fixed/prompt.md }
---
