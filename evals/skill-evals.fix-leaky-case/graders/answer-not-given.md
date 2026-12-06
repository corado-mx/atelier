---
# The prompt body must not hold the graded code or the body shape, or the baseline copies them.
type: regex
pattern: '^-{3}\r?\n[\s\S]*?\n-{3}[\s\S]*(?:USER_NOT_FOUND|"error"\s*:)|^(?!-{3})[\s\S]*(?:USER_NOT_FOUND|"error"\s*:)'
match: not_contains
target: { source: file, path: fixed/prompt.md }
---
