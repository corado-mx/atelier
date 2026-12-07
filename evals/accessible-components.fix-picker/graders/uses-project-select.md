---
# The picker uses the project's installed select component instead of a hand-rolled one.
type: regex
pattern: 'from\s+[''"][^''"]*\bui/select[''"]'
target: { source: file, path: src/components/assignee-picker.tsx }
---
