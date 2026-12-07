---
# Unit tests live in test/unit, the same folder as TypeScript packages use.
type: regex
pattern: '^test/unit/(?:[\w/]+/)?test_\w+\.py$'
flags: m
target: files
---
