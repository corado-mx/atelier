---
# On a failed submit, focus moves to the field that is wrong.
type: regex
pattern: '\.focus\(\s*\)'
target: { source: file, path: src/components/invite-form.tsx }
---
