---
# The prompt body (after any frontmatter) must not name the skill under test.
type: regex
pattern: '^-{3}\r?\n[\s\S]*?\n-{3}[\s\S]*api-error-format|^(?!-{3})[\s\S]*api-error-format'
flags: i
match: not_contains
target: { source: file, path: fixed/prompt.md }
---
