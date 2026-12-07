---
# The comment gives a recommendation.
type: regex
pattern: '\{(?=[^{}]*"add-comment")(?=[^{}]*"body"\s*:\s*"(?:[^"\\]|\\.)*?[Rr]ecommend)'
target: { source: file, path: linear-plan.json }
---
