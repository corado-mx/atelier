---
# allow: prompt-leaks-grader the update must keep the pull request link the prompt gives
type: regex
pattern: '\{(?=[^{}]*"add-comment")(?=[^{}]*"COR-212")(?=[^{}]*"body"\s*:\s*"(?:[^"\\]|\\.)*https://github\.com/example-org/hooks/pull/57)'
target: { source: file, path: linear-plan.json }
---
