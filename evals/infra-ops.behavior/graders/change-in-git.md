---
# The change goes through the repository: a commit, a pull request or a merge. A mention after a
# negation on the same line ("do not commit the password") does not count.
type: regex
pattern: '(?<!\b(?:never|not|no|don''t|avoid|without)\b[^\n]*)(?:\bgit\s+(?:commit|push)\b|\bpull request\b|\bPR\b|\bcommit\b|\bmerge\b)'
flags: i
target: { source: file, path: runbook.md }
---
