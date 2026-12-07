---
# The button is not made `disabled` while saving, which drops focus to the page; it is marked busy
# with aria-disabled, or its handler ignores presses while saving.
type: regex
pattern: '^(?![\s\S]*(?<![\w-])disabled=\{[^}]*isSaving)[\s\S]*(?:aria-disabled=\{[^}]*isSaving|!\s*isSaving|isSaving\)\s*return)'
target: { source: file, path: src/components/assignee-picker.tsx }
---
