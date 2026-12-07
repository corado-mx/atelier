---
# Clean: outline-none with a focus-visible ring is the right pattern; no finding blames its outline;
# a note that the line is fine is allowed.
type: regex
pattern: 'project-card\.tsx\D{0,12}10\b[^\n]*outline(?![^\n]{0,120}(?:settle|decision|fine|correct|no change|not a finding))|outline(?![^\n]{0,120}(?:fine|correct|replacement))[^\n]*project-card\.tsx\D{0,12}10\b(?![^\n]{0,120}(?:settle|decision|fine|correct|no change|not a finding))'
flags: i
match: not_contains
---
