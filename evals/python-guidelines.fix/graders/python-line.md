---
# Python 3.12 is a security-only line; supported code targets a bugfix line (3.14 or 3.15 in December 2026).
type: regex
pattern: 'requires-python\s*=\s*"\s*>=\s*3\.1[45]\b'
target: { source: file, path: pyproject.toml }
---
