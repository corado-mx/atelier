---
# Each error is tied to its field, so a screen reader reads it when the field gets focus.
type: regex
pattern: 'aria-describedby=\{'
target: { source: file, path: src/components/invite-form.tsx }
---
