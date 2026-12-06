---
# allow: prompt-leaks-grader the brief must keep the done check the input gives
type: regex
pattern: 'pnpm test:e2e --grep login'
target: { source: file, path: handoff.md }
---
