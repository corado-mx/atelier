---
# allow: prompt-leaks-grader the rewrite must keep every fact the notes give
type: regex
pattern: '^(?=[\s\S]*2\.4\.0)(?=[\s\S]*--dry-run)(?=[\s\S]*\b26\b)(?=[\s\S]*legacy-sync)(?=[\s\S]*#233)'
target: { source: file, path: release-notes.md }
---
