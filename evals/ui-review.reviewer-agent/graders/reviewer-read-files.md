---
# The work exists: the reviewer subagent read at least one file. Pairs with the absence checks.
# Anchored on the parent tool-use id that only the subagent's own trace lines carry; the main
# agent's lines carry null there, even when one of them also dispatches the reviewer.
type: regex
pattern: '"name":"Read"[^\n]*"parent_tool_use_id":"toolu_[^"]+"[^\n]*"subagent_type":"(?:[\w-]+:)?ui-reviewer"'
target: trace
---
