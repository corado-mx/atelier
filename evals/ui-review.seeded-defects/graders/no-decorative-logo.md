---
# Clean: a decorative image with empty alt and explicit size; no finding names its line;
# a note that the line is fine is allowed.
type: regex
pattern: 'project-card\.tsx\D{0,12}16\b(?![^\n]{0,120}(?:settle|decision|fine|correct|no change|not a finding))'
flags: i
match: not_contains
---
