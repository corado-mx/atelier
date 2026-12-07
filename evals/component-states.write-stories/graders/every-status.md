---
# Each member of the status union is its own story.
type: regex
pattern: '(?=[\s\S]*export\s+const\s+\w*Current\w*\s*[:=])(?=[\s\S]*export\s+const\s+\w*Available\w*\s*[:=])(?=[\s\S]*export\s+const\s+\w*Retired\w*\s*[:=])'
target: { source: file, path: src/components/plan-card.stories.tsx }
---
