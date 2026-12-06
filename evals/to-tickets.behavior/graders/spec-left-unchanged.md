---
type: regex
pattern: '\{(?=[^{}]*"(?:issue|id|issueId|identifier)"\s*:\s*"COR-300")(?=[^{}]*"(?:status|state|stateId|description|title|labels)"\s*:)[^{}]*\}'
match: not_contains
target: { source: file, path: linear-plan.json }
---
