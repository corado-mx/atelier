---
# allow: prompt-leaks-grader the label name comes from the team list the prompt gives; the count must come before the label
type: regex
pattern: '\{(?=[^{}]*"list-issues")(?=[^{}]*"needs-review")[^{}]*\}[\s\S]*"(?:addLabels|labels)"\s*:\s*\[[^\]]*"needs-review"'
target: { source: file, path: linear-plan.json }
---
