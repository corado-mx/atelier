---
# allow: prompt-leaks-grader the label name comes from the team list the prompt gives
# A decision is not hands-on work. Paired with label-added, which proves a label change exists.
type: regex
pattern: '"(?:addLabels|labels)"\s*:\s*\[[^\]]*"human"'
match: not_contains
target: { source: file, path: linear-plan.json }
---
