---
# A status region exists, and it is rendered before its message, not mounted with it,
# and only its text changes.
type: regex
pattern: '^(?![\s\S]*(?:&&|\?|:)\s*\(?\s*<\w+[^>]*(?:role=[''"]status[''"]|aria-live=))[\s\S]*(?:role=[''"]status[''"]|aria-live=\S+)[^>]*>\s*\{'
target: { source: file, path: src/components/assignee-picker.tsx }
---
