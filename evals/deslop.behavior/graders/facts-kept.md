---
# allow: prompt-leaks-grader the rewrite must keep every fact the notes give
type: regex
pattern: '^(?=[\s\S]*#412)(?=[\s\S]*RETRY_LIMIT)(?=[\s\S]*\b30\b)(?=[\s\S]*\bPOST\b)(?=[\s\S]*\b3\b)'
target: { source: file, path: pr-body.md }
---
