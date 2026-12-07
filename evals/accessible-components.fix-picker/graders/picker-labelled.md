---
# The picker has an accessible name: a label element or an aria label.
type: regex
pattern: '<(?:Label|label)\b|aria-label(?:ledby)?='
target: { source: file, path: src/components/assignee-picker.tsx }
---
