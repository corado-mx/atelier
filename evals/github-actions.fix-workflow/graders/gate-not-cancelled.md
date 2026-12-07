---
# The gate runs after a failed job (a skipped required job reports success) but not on a cancelled run.
type: regex
pattern: '!\s*cancelled\(\)'
target: { source: file, path: .github/workflows/build.yml }
---
