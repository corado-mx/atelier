---
# No file written or edited by the reviewer subagent (its own lines only, see
# reviewer-read-files). The main agent writes the file, which is allowed.
type: regex
pattern: '"name":"(?:Write|Edit|MultiEdit|NotebookEdit)"[^\n]*"parent_tool_use_id":"toolu_[^"]+"[^\n]*"subagent_type":"(?:[\w-]+:)?ui-reviewer"'
match: not_contains
target: trace
---
