---
# An array prop reaches the empty state.
type: regex
pattern: 'export\s+const\s+\w*(?:Empty|NoFeatures)\w*\s*[:=]'
target: { source: file, path: src/components/plan-card.stories.tsx }
---
