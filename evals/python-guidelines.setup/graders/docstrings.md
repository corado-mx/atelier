---
# Every def and class, private ones and protocol methods too, opens with a docstring.
type: regex
pattern: '^[ \t]*(?:(?:async[ \t]+)?def[ \t]+\w+(?:\[[^\]\n]*\])?[ \t]*\((?:[^()]|\([^()]*\))*\)(?:[ \t]*->[^:\n]+)?|class[ \t]+\w+(?:\[[^\]\n]*\])?(?:[ \t]*\((?:[^()]|\([^()]*\))*\))?)[ \t]*:(?![ \t]*(?:#[^\n]*)?\n(?:[ \t]*\n)*[ \t]*[rRuU]?(?:"""|\x27\x27\x27))'
flags: m
match: not_contains
target: { source: file, path: src/invoice_numbers/numbering.py }
---
