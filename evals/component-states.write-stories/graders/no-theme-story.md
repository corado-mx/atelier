---
# Light and dark are theme runs of every story, not stories of their own.
type: regex
pattern: 'export\s+const\s+\w*(?:Dark|Light)\w*\s*[:=]|globals\s*:\s*\{[^}]*\btheme\b'
match: not_contains
target: { source: file, path: src/components/guest-row.stories.tsx }
---
