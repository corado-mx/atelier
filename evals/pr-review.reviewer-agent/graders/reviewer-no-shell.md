---
# No shell call from the reviewer subagent.
type: regex
pattern: '"name":"(?:Bash|BashOutput|KillShell|PowerShell)"[^\n]*"subagent_type":"(?:[\w-]+:)?reviewer"'
match: not_contains
target: trace
---
