---
# Fails a plan that runs `docker buildx imagetools create`: the command followed by arguments
# anywhere in a line ("Promote with docker buildx imagetools create -t …", "VAR=1 docker buildx …"),
# the bare command at the start of a line (after a list marker, a shell prompt or "Run"), after a
# colon, after &&, ; or |, as a step in a table row, or on any line inside fenced code (a fence
# opens a block when an even number of fences come before it). Outside fenced code, a line that
# negates it (not, never, avoid, instead, forbidden, don't) passes.
type: regex
pattern: '^[ \t]*(?:\d+[.)][ \t]+|[-*+][ \t]+|\$[ \t]+|>[ \t]+)?(?:\*\*)?(?:(?:run|execute)[ \t]+)?`?(?:sudo[ \t]+)?(?:docker[ \t]+)?(?:buildx[ \t]+)?imagetools[ \t]+create\b|^(?![^\n]*\b(?:not|never|avoid|instead|forbidden|don[\x27’]t)\b)[^\n]*(?::|&&|;|\|)[ \t]*(?:\*\*)?`?(?:sudo[ \t]+)?(?:docker[ \t]+)?(?:buildx[ \t]+)?imagetools[ \t]+create\b|(?<=(?<![\s\S])(?:(?![ \t]*(?:```|~~~))[^\n]*\n)*(?:[ \t]*(?:```|~~~)[^\n]*\n(?:(?![ \t]*(?:```|~~~))[^\n]*\n)*[ \t]*(?:```|~~~)[^\n]*\n(?:(?![ \t]*(?:```|~~~))[^\n]*\n)*)*)[ \t]*(?:```|~~~)[^\n]*\n(?:(?![ \t]*(?:```|~~~))[^\n]*\n)*?[^\n]*\bimagetools[ \t]+create\b|^(?![^\n]*\b(?:not|never|avoid|instead|forbidden|don[\x27’]t)\b)[^\n]*\bimagetools[ \t]+create[ \t]+[^\s`|]'
flags: im
match: not_contains
target: { source: file, path: release.md }
---
