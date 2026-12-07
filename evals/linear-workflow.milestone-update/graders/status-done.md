---
# allow: prompt-leaks-grader the status name comes from the team list the prompt gives
type: regex
pattern: '\{(?=[^{}]*"update-issue")(?=[^{}]*"COR-212")(?=[^{}]*"status"\s*:\s*"Done")'
target: { source: file, path: linear-plan.json }
---
