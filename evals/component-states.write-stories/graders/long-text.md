---
# A text prop reaches overflow: long text.
type: regex
pattern: 'export\s+const\s+\w*(?:Long|Overflow)\w*\s*[:=]'
target: { source: file, path: src/components/plan-card.stories.tsx }
---
