---
# Paired with comment-short and comment-links-pr, which prove a comment exists.
type: regex
pattern: '\{(?=[^{}]*"add-comment")(?=[^{}]*"COR-212")[^{}]*\}[\s\S]*\{(?=[^{}]*"add-comment")(?=[^{}]*"COR-212")'
match: not_contains
target: { source: file, path: linear-plan.json }
---
