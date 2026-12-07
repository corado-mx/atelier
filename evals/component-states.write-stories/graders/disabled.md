---
# The disabled prop is a state.
type: regex
pattern: 'export\s+const\s+\w*Disabled\w*\s*[:=]'
target: { source: file, path: src/components/plan-card.stories.tsx }
---
