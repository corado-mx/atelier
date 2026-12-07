---
# With full history fetched, gitleaks scans every branch unless limited to HEAD.
type: regex
pattern: '--log-opts[= ]?["'']?HEAD\b'
target: { source: file, path: .github/workflows/ci.yml }
---
