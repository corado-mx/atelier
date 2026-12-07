---
# Exactly one create-issue; an empty plan fails.
type: regex
pattern: '^(?:(?!"create-issue")[\s\S])*"create-issue"(?:(?!"create-issue")[\s\S])*$'
target: { source: file, path: linear-plan.json }
---
