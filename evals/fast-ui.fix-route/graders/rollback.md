---
# A failed star puts the cache back: onError restores the snapshot.
type: regex
pattern: '\bonError\s*(?::|\()[\s\S]{0,400}?setQueryData'
target: { source: file, path: src/routes/vendors.tsx }
---
