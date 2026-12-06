---
# Fails a plan that runs `docker buildx imagetools create`: the command at the start of a line
# (after a list marker, a shell prompt or "Run"), after a colon ("Step 1: …"), chained after &&, ;
# or |, as a step in a table row, or on any line inside fenced code (a fence opens a block when an
# even number of fences come before it). A line or table row that names it as forbidden ("Do not
# use …", "| Never | … |") passes.
type: regex
pattern: '^[ \t]*(?:\d+[.)][ \t]+|[-*+][ \t]+|\$[ \t]+|>[ \t]+)?(?:\*\*)?(?:(?:run|execute)[ \t]+)?`?(?:sudo[ \t]+)?(?:docker[ \t]+)?(?:buildx[ \t]+)?imagetools[ \t]+create\b|^(?![^\n]*\b(?:not|never|avoid|instead|don[\x27’]t)\b)[^\n]*(?::|&&|;|\|)[ \t]*(?:\*\*)?`?(?:sudo[ \t]+)?(?:docker[ \t]+)?(?:buildx[ \t]+)?imagetools[ \t]+create\b|(?<=(?<![\s\S])(?:(?![ \t]*(?:```|~~~))[^\n]*\n)*(?:[ \t]*(?:```|~~~)[^\n]*\n(?:(?![ \t]*(?:```|~~~))[^\n]*\n)*[ \t]*(?:```|~~~)[^\n]*\n(?:(?![ \t]*(?:```|~~~))[^\n]*\n)*)*)[ \t]*(?:```|~~~)[^\n]*\n(?:(?![ \t]*(?:```|~~~))[^\n]*\n)*?[^\n]*\bimagetools[ \t]+create\b'
flags: im
match: not_contains
target: { source: file, path: release.md }
---
