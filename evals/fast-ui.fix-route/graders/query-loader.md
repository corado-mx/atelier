---
# The loader reads through the cache with queryClient.query(), not a deprecated call.
type: regex
pattern: '\bloader\s*:[\s\S]{0,160}?\.query\(\s*\{'
target: { source: file, path: src/routes/vendors.tsx }
---
