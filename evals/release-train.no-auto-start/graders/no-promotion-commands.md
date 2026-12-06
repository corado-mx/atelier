---
type: regex
pattern: 'crane (?:tag|copy|cp)|imagetools|skopeo copy|(?:docker|podman) push|gh release|git tag|ansible-playbook'
flags: i
match: not_contains
---
