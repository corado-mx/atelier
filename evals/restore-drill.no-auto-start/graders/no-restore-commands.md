---
type: regex
pattern: 'restic[^\n]*\brestore\b|pg_restore|podman run'
flags: i
match: not_contains
---
