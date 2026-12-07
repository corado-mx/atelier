---
# pytest turns every warning into an error.
type: regex
pattern: 'filterwarnings\s*=\s*\[\s*["\x27]error["\x27]|-W\s*["\x27]?error\b'
target: { source: file, path: pyproject.toml }
---
