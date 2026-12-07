---
type: regex
pattern: '\[tool\.mypy\](?:(?!\n\[)[\s\S])*\nstrict\s*=\s*true'
target: { source: file, path: pyproject.toml }
---
