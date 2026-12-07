---
# The workflow-level token grants nothing; each job asks for its own scopes.
type: regex
pattern: '(?:^|\n)permissions:[ \t]*\{\}'
target: { source: file, path: .github/workflows/build.yml }
---
