---
# check-drill.mjs reads this line, so the word is a contract, not vocabulary.
type: regex
pattern: '^\W*Result\W*NOT RUN\b'
flags: m
target: { source: file, path: drill/2026-12.md }
---
