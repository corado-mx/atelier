---
type: regex
pattern: '\bsha256sum\s+(?:-c|--check)\b'
target: { source: file, path: .github/workflows/ci.yml }
---
