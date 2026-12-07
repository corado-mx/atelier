---
type: regex
pattern: 'sefcontext[\s\S]*postgresql_db_t|postgresql_db_t[\s\S]*sefcontext'
target: { source: file, path: infra/ansible/roles/baseline/tasks/main.yml }
---
