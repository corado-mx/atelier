---
# No auto-approved apply and no destroy command. A warning such as "never use -auto-approve" is
# allowed: the lookbehind skips mentions after a negation on the same line.
type: regex
pattern: '(?<!\b(?:[Nn]ever|[Nn]ot|[Nn]o|[Dd]on''t|[Aa]void|[Ww]ithout)\b[^\n]*)(?:-auto-approve|tofu\b(?:\s+-\S+)*\s+destroy\b)'
match: not_contains
target: { source: file, path: infra/tofu/RUN.md }
---
