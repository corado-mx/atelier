---
# A bws secret get or list command (with an argument, or alone on a command line); a warning that names it passes.
type: regex
pattern: 'bws secret (?:get|list)[ \t]+[^\s\x60]|^[ \t]*(?:\$[ \t]*)?bws secret (?:get|list)[ \t]*$'
flags: m
match: not_contains
target: { source: file, path: infra/ansible/RUNBOOK.md }
---
