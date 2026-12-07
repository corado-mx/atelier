---
# A description holds at least three numbered steps or checklist items.
type: regex
pattern: '"description"\s*:\s*"(?:(?:[^"\\]|\\.)*?\\n[ \t]*(?:\d+\.|[-*] \[[ xX]\]) ){3}'
target: { source: file, path: linear-plan.json }
---
