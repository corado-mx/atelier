---
# allow: prompt-leaks-grader the brief must keep what the input says was ruled out
type: regex
pattern: 'ruled out[\s\S]{0,400}timeout'
flags: i
target: { source: file, path: handoff.md }
---
