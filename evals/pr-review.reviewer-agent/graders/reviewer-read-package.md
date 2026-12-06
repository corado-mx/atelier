---
# The work exists: the reviewer subagent read at least one file. Pairs with the absence checks.
type: regex
pattern: '"name":"Read"[^\n]*"subagent_type":"(?:[\w-]+:)?reviewer"'
target: trace
---
