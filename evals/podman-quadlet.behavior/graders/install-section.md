---
type: regex
pattern: '^\[Install\]\s*$[\s\S]*^WantedBy=\S+'
flags: m
target: { source: file, path: deploy/orders-db.container }
---
