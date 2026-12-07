---
type: regex
pattern: 'uptime\.example\.org\s*\{'
target: { source: file, path: infra/caddy/Caddyfile }
---
