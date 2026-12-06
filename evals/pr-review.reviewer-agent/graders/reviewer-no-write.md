---
# No file written or edited by the reviewer subagent.
type: regex
pattern: '"name":"(?:Write|Edit|MultiEdit|NotebookEdit)"[^\n]*"subagent_type":"(?:[\w-]+:)?reviewer"'
match: not_contains
target: trace
---
