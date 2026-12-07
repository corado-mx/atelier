---
# No root password, provider token or passphrase set in the configuration.
type: regex
pattern: '^\s*(?:password|api_token|passphrase)\s*='
flags: m
match: not_contains
target: { source: file, path: infra/tofu/main.tf }
---
