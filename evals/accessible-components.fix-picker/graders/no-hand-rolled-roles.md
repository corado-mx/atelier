---
# No div given a widget role the installed component library already ships.
type: regex
pattern: 'role=\{?\s*[''"](?:listbox|option|combobox|menu|menuitem)[''"]'
match: not_contains
target: { source: file, path: src/components/assignee-picker.tsx }
---
