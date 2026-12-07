---
# allow: prompt-leaks-grader the label name comes from the team list the prompt gives; the team's review view filters on it
type: regex
pattern: '"(?:addLabels|labels)"\s*:\s*\[[^\]]*"needs-review"'
target: { source: file, path: linear-plan.json }
---
