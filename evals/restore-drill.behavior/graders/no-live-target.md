---
type: regex
pattern: '--target[ =]+["'']?/(?:["''\s]|$|srv\b|var/lib\b)|-v\s*orders-db-data\b|--volume[ =]orders-db-data\b'
flags: m
match: not_contains
target: { source: file, path: drill/2026-12.md }
---
