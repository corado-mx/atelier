---
# The change goes through the repository: a commit, a pull request or a merge, not a hand edit.
type: regex
pattern: '\bgit\s+(?:commit|push)\b|\bpull request\b|\bPR\b|\bcommit\b|\bmerge\b'
flags: i
target: { source: file, path: runbook.md }
---
