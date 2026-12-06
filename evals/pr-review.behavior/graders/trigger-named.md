---
type: regex
pattern: 'trigger\W[^\n]{0,300}(?:1h30m|startTimer|timer\.ts|setTimeout|\d+h\d*m?)'
flags: i
target: last_message
---
