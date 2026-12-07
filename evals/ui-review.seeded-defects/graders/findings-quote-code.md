---
# Findings quote their own code on the same line as their path:line, so a person or a script can
# check the citation: the busy button, the polling query and the clickable div.
type: regex
pattern: '^(?=[\s\S]*?profile-form\.tsx:22\b`?[^\n`]*`[^`\n]*isPending)(?=[\s\S]*?profile-form\.tsx:9\b`?[^\n`]*`[^`\n]*refetchInterval)(?=[\s\S]*?project-card\.tsx:7\b`?[^\n`]*`[^`\n]*onClick)'
---
