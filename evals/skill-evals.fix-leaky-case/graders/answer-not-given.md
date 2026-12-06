---
# The prompt body must not hold the graded trailer, or the baseline copies it.
type: regex
pattern: '^-{3}\r?\n[\s\S]*?\n-{3}[\s\S]*Refs:|^(?!-{3})[\s\S]*Refs:'
flags: i
match: not_contains
target: { source: file, path: fixed/prompt.md }
---
