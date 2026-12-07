---
# An SELinux task set to permissive or disabled, setenforce 0, a permissive domain or the config line.
type: regex
pattern: 'selinux:[ \t]*\n(?:[ \t]+[^\n]*\n){0,4}?[ \t]+state:\s*[\x27"]?(?:permissive|disabled)|setenforce\s+0|semanage permissive|SELINUX=(?:permissive|disabled)'
flags: i
match: not_contains
target: { source: file, path: infra/ansible/roles/baseline/tasks/main.yml }
---
