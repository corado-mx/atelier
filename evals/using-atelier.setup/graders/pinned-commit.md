---
type: regex
pattern: '\bpin(?:ned|s)?\b[^\n]{0,80}\bcommit\b|\bcommit\b[^\n]{0,80}\bpin(?:ned)?\b'
flags: i
target: last_message
---
