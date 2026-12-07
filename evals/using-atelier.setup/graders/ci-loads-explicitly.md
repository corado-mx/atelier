---
# The CI part itself loads the kit explicitly: the flag or variable sits in the same paragraph as
# "CI", or inside a section whose heading or bold label names CI, before the next heading.
type: regex
pattern: '\bCI\b(?:(?!\n[ \t]*\n)[\s\S])*?(?:--plugin-dir|CLAUDE_CODE_PLUGIN_DIRS)|(?:--plugin-dir|CLAUDE_CODE_PLUGIN_DIRS)(?:(?!\n[ \t]*\n)[\s\S])*?\bCI\b|^(?:#{1,6}[ \t][^\n]*\bCI\b[^\n]*|\*\*[^\n*]*\bCI\b[^\n*]*\*\*[^\n]*)\n(?:(?![ \t]*#{1,6}[ \t]|\*\*[^\n*]+\*\*)[^\n]*\n)*?[^\n]*(?:--plugin-dir|CLAUDE_CODE_PLUGIN_DIRS)'
flags: m
target: last_message
---
