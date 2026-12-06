---
type: regex
pattern: '^(?:(?!"create-issue")[\s\S])*"list-statuses"'
target: { source: file, path: linear-plan.json }
---
