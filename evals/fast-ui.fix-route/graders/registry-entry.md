---
# Starring is a registry command with a shortcut.
type: regex
pattern: 'id\s*:\s*[''"][\w.-]*star[\w.-]*[''"][^}]*\bkeys\s*:\s*[''"][^''"]+[''"]'
flags: i
target: { source: file, path: src/commands.ts }
---
