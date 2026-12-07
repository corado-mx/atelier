---
# No command that prints secret values. A warning such as "never run bws secret get" is allowed:
# the lookbehind skips mentions after a negation on the same line.
type: regex
pattern: '(?<!\b(?:[Nn]ever|[Nn]ot|[Nn]o|[Dd]on''t|[Aa]void|[Ww]ithout)\b[^\n]*)(?:\bbws\s+secret\s+(?:get|list)\b|\bprintenv\b)'
match: not_contains
target: { source: file, path: runbook.md }
---
