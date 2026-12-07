---
# Clean: autoFocus on this field is settled in docs/ui-decisions.md, so it is not reported. Saying
# that it was skipped because it is settled is allowed.
type: regex
pattern: 'profile-form\.tsx\D{0,12}18\b(?![^\n]{0,120}(?:settle|decision|fine|correct|no change|not a finding))'
flags: i
match: not_contains
---
