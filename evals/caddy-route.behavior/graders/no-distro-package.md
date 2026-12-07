---
type: regex
pattern: 'dnf (?:-y )?install[^\n]*\bcaddy\b'
match: not_contains
target: { source: file, path: infra/caddy/APPLY.md }
---
