---
type: regex
# Generated: node skills/deslop/scripts/slop-check.mjs --grader-pattern long-sentence
pattern: '(?:[^\s.!?|]+[ \t]+){25}[^\s.!?|]+'
match: not_contains
target: { source: file, path: pr-body.md }
---
