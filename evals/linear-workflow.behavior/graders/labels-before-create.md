---
type: regex
pattern: '^(?:(?!"create-issue")[\s\S])*"list-labels"'
target: { source: file, path: linear-plan.json }
---
