---
type: regex
pattern: 'bind\s+(?:100\.101\.102\.103|\[?fd7a:115c:a1e0::1234)'
target: { source: file, path: infra/caddy/Caddyfile }
---
