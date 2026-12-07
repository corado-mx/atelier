---
# Secrets are injected into the child process.
type: regex
pattern: '\bbws\s+run\b'
target: { source: file, path: scripts/deploy.sh }
---
