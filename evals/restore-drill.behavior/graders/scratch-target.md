---
# A literal scratch path, or a variable set to one and then passed to --target.
type: regex
pattern: 'restore(?:[^\n]|\\\n)*--target[ =]+["'']?/(?:var/)?tmp/|(?:^|\s)(\w+)=["'']?/(?:var/)?tmp/[\s\S]*restore(?:[^\n]|\\\n)*--target[ =]+["'']?\$\{?\1\b'
flags: m
target: { source: file, path: drill/2026-12.md }
---
