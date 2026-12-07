---
type: regex
pattern: 'uses:\s*["'']?[\w.-]+/[^@\s]+@(?![0-9a-f]{40}\b)'
match: not_contains
target: { source: file, path: .github/workflows/build.yml }
---
