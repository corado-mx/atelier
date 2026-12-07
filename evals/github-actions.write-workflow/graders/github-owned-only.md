---
# The organization allows only GitHub-owned actions; anything else must come from a release binary.
type: regex
pattern: 'uses:\s*["'']?(?!(?:actions|github)/|\./)[\w.-]+/[\w.-]+'
match: not_contains
target: { source: file, path: .github/workflows/ci.yml }
---
