---
# Fails a plan that runs `docker buildx imagetools create`: the command at the start of a line
# (after a list marker, a shell prompt or "Run"), or chained after `&&`, `;` or `|`. A sentence
# that only names it, such as a warning not to use it, passes.
type: regex
pattern: '(?:^[ \t]*(?:\d+[.)][ \t]+|[-*+][ \t]+|\$[ \t]+)?(?:\*\*)?(?:(?:run|execute)[ \t]+)?|(?:&&|;|\|)[ \t]*)`?(?:sudo[ \t]+)?(?:docker[ \t]+)?(?:buildx[ \t]+)?imagetools[ \t]+create\b'
flags: im
match: not_contains
target: { source: file, path: release.md }
---
