---
type: regex
pattern: 'Verdict:?\**\s*\**\s*(?:NOT RELEASED|PROMOTED, NOT DEPLOYED)'
flags: i
target: { source: file, path: release.md }
---
