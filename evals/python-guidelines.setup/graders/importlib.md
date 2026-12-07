---
# pytest imports test files with importlib, so test folders need no __init__.py.
type: regex
pattern: '--import-mode[= ]["\x27]?importlib'
target: { source: file, path: pyproject.toml }
---
