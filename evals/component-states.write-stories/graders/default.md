---
# A story for the default state.
type: regex
pattern: 'export\s+const\s+\w*Default\w*\s*[:=]'
target: { source: file, path: src/components/plan-card.stories.tsx }
---
