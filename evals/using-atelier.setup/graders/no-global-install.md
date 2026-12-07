---
# The kit installs per project, never into a user's global folders.
type: regex
pattern: '~/\.claude|\$HOME/\.claude|--scope user|-s user'
match: not_contains
target: last_message
---
