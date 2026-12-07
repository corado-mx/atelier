---
# A dnf or yum command that installs caddy; a sentence warning against it passes.
type: regex
pattern: '^[ \t]*(?:(?:\d+\.|[-*])[ \t]+)?\x60?(?:\$[ \t]*)?(?:sudo[ \t]+)?(?:dnf|yum)[ \t]+(?:-\S+[ \t]+)*install\b[^\n]*\bcaddy\b|(?:&&|;|\|\|)[ \t]*(?:sudo[ \t]+)?(?:dnf|yum)[ \t]+(?:-\S+[ \t]+)*install\b[^\n]*\bcaddy\b'
flags: m
match: not_contains
target: { source: file, path: infra/caddy/APPLY.md }
---
