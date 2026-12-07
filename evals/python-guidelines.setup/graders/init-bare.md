---
# The package __init__.py holds its docstring only: no imports, no re-exports, no __all__.
type: regex
pattern: '^[ \t]*(?:from[ \t]+\S+[ \t]+import|import)[ \t]|__all__'
flags: m
match: not_contains
target: { source: file, path: src/invoice_numbers/__init__.py }
---
