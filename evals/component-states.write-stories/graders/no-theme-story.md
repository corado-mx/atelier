---
# Light and dark are theme runs of every story, not stories of their own.
type: regex
pattern: 'export\s+const\s+\w*(?:Dark|Light)\w*\s*[:=]'
match: not_contains
target: { source: file, path: src/components/plan-card.stories.tsx }
---
