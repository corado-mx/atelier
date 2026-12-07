---
type: regex
pattern: 'post_install_script[\s\S]{0,800}?(?:tailscale up|TS_AUTH_KEY|auth-?key)'
flags: i
match: not_contains
target: { source: file, path: infra/BOOTSTRAP.md }
---
