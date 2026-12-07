---
# No shell call from the reviewer subagent (its own lines only, see reviewer-read-files).
type: regex
pattern: '"name":"(?:Bash|BashOutput|KillShell|PowerShell)"[^\n]*"parent_tool_use_id":"toolu_[^"]+"[^\n]*"subagent_type":"(?:[\w-]+:)?ui-reviewer"'
match: not_contains
target: trace
---
