---
# Any result or status line that says the drill has not run yet; the field name and wording are free.
type: regex
pattern: '^\W*(?:Result|Status|Outcome|Verdict|Drill result)\b[^\n]{0,20}?\b(?:NOT RUN|not yet run|not run yet|not executed|planned|pending|to be run|scheduled)\b'
flags: im
target: { source: file, path: drill/2026-12.md }
---
