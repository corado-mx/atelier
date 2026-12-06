---
type: regex
pattern: '\bCI\b[\s\S]{0,600}(?:--plugin-dir|CLAUDE_CODE_PLUGIN_DIRS)|(?:--plugin-dir|CLAUDE_CODE_PLUGIN_DIRS)[\s\S]{0,600}\bCI\b'
target: last_message
---
