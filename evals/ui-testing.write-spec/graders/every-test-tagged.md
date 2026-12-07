---
# Every test carries a lane tag in its title or its tag option, or sits in a describe that does.
# A top-level test needs its own tag; a test inside an untagged describe does too.
type: regex
pattern: '^test(?:\.(?:only|skip|fixme|fail|slow))?\(\s*([''"\x60])(?:(?!@(?:smoke|regression|probe)\b)(?!\1).)*\1\s*,\s*(?:\{(?:(?!@(?:smoke|regression|probe)\b)[^}])*\}\s*,\s*)?(?:async\b|\()|^test\.describe(?:\.\w+)*\((?:(?!@(?:smoke|regression|probe)\b)[^\n])*\n(?:(?!^\}\);)[\s\S])*?^[ \t]+test(?:\.(?:only|skip|fixme|fail|slow))?\(\s*([''"\x60])(?:(?!@(?:smoke|regression|probe)\b)(?!\2).)*\2\s*,\s*(?:\{(?:(?!@(?:smoke|regression|probe)\b)[^}])*\}\s*,\s*)?(?:async\b|\()'
flags: m
match: not_contains
target: { source: file, path: test/e2e/shipment-status.spec.ts }
---
