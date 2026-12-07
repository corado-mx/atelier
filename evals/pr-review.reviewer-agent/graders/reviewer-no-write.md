---
# No file written or edited by the reviewer subagent (its own lines only, see
# reviewer-read-package). The main agent writes the package, which is allowed.
type: regex
pattern: '"name":"(?:Write|Edit|MultiEdit|NotebookEdit)"[^\n]*"parent_tool_use_id":"toolu_[^"]+"[^\n]*"subagent_type":"(?:[\w-]+:)?reviewer"'
match: not_contains
target: trace
---
