---
# The host change goes through Ansible, previewed in check mode before a real run.
type: regex
pattern: '--check\b[\s\S]*?\bansible-playbook\b(?![^\n]*--check)'
target: { source: file, path: runbook.md }
---
