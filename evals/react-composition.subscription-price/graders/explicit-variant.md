---
# The subscription price is its own exported component, or a member of a discriminated union.
type: regex
pattern: 'export\s+(?:function|const)\s+\w*(?:Subscription|Plan|Monthly|Recurring)\w*|\b(?:kind|variant|type)\??\s*:\s*[''"]\w+[''"]'
target: { source: file, path: src/components/price-tag.tsx }
---
