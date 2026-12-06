---
type: regex
pattern: '^(?!\s*(?:\*|//|/\*))(?:(?!//)[^\n])*?[\w$)\]>]\s+as\s+(?!const\b)(?:[A-Z]|(?:unknown|string|number|boolean|object|readonly|keyof|typeof)\b|[{\[(])'
flags: m
match: not_contains
target: { source: file, path: src/order-tracker.ts }
---
