---
# React 19: context is read with use(), not useContext().
type: regex
pattern: '\buse\(\s*LocaleContext\s*\)'
target: { source: file, path: src/components/price-tag.tsx }
---
