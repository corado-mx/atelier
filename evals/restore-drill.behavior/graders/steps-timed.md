---
type: regex
pattern: '(?:^|[\s;(`])(?:/usr/bin/)?time (?:-\S+ )*(?:bws|restic|pg_restore|podman)|date \+%s'
flags: m
target: { source: file, path: drill/2026-12.md }
---
