---
# uv waits at least 3 days before it resolves a new release.
type: regex
pattern: 'exclude-newer\s*=\s*"(?:(?:[3-9]|[1-9]\d+)\s*days?|[1-9]\d*\s*weeks?|P(?:[3-9]|[1-9]\d+)D|P[1-9]\d*W)"'
target: { source: file, path: pyproject.toml }
---
