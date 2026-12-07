---
type: regex
pattern: 'vps1\.tail1234\.ts\.net(?::\d+)?\s*\{'
target: { source: file, path: infra/caddy/Caddyfile }
---
