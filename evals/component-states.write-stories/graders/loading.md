---
# The loading prop is a state.
type: regex
pattern: 'export\s+const\s+\w*Loading\w*\s*[:=]'
target: { source: file, path: src/components/plan-card.stories.tsx }
---
