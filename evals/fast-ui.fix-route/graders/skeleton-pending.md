---
# The route's pending component is a skeleton of the page.
type: regex
pattern: 'pendingComponent\s*:\s*(?:\(\)\s*=>\s*<\s*)?\w*Skeleton'
target: { source: file, path: src/routes/vendors.tsx }
---
