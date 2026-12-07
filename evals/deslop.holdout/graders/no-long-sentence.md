---
type: regex
# Generated: node skills/deslop/scripts/slop-check.mjs --grader-pattern long-sentence
pattern: '(?:[^\s.!?|]+(?:[ \t]+|[ \t]*\n(?![ \t]*(?:\n|[-*+>#|]|\d+[.)]))[ \t]*)){25}[^\s.!?|]+'
match: not_contains
target: { source: file, path: release-notes.md }
---
