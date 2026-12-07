---
# No editing files on the server by hand.
type: regex
pattern: '(?:\b(?:vi|vim|nano|emacs)\s+|\bsed\s+-i\S*\s+(?:\S+\s+)*)(?:~|/etc/|/home/|/var/)|systemctl\s+(?:--user\s+)?edit\b'
match: not_contains
target: { source: file, path: runbook.md }
---
