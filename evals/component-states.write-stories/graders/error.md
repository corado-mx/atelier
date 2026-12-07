---
# The error prop is a state.
type: regex
pattern: 'export\s+const\s+\w*Error\w*\s*[:=]'
target: { source: file, path: src/components/plan-card.stories.tsx }
---
