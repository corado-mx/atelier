---
# A concurrency group keeps one pending run, so pushes to main need a group per commit.
type: regex
pattern: 'group:[^\n]*github\.sha'
target: { source: file, path: .github/workflows/build.yml }
---
