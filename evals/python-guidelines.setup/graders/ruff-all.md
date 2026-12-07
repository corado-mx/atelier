---
# ruff selects every stable rule, then ignores by name.
type: regex
pattern: '(?:\[tool\.ruff\.lint\](?:(?!\n\[)[\s\S])*\n|\[tool\.ruff\](?:(?!\n\[)[\s\S])*\nlint\.)select\s*=\s*\[\s*"ALL"\s*,?\s*\]'
target: { source: file, path: pyproject.toml }
---
