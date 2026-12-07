# Secret values reach a run only as environment variables, and never reach its output

Ansible files hold the names of secrets. The values come from `bws run --` at run time and every
task that touches one hides its arguments and its diff.

## Why

- A value in `group_vars`, an inventory or `-e` lands in git, shell history or the process list.
- `--diff` prints the rendered template. A template that holds a password prints the password,
  unless the task sets `diff: false` or `no_log: true`.
- A failed task prints its arguments. `no_log: true` replaces them with a placeholder.
- `bws secret get` prints the value into the terminal and the agent's context; `bws run --` puts it
  only into the child process's environment.
- `no_log`, `diff: false` and file modes guard different channels: the task log, the diff and the
  file on the host. A secret file on the host also needs mode `0600`, or `0640` with a dedicated
  group that only the service's user is in.

## Wrong

```sh
ansible-playbook playbooks/site.yml -e db_password="$(bws secret get 3f1c... | jq -r .value)"
```

```yaml
# group_vars/all.yml
db_password: correct-horse-battery
```

## Right

```yaml
# group_vars/all.yml - names only
db_password_env: DB_APP_PASSWORD

# roles/postgres_app/tasks/main.yml
- name: Set the app role's password
  community.postgresql.postgresql_user:
    name: app
    password: "{{ lookup('ansible.builtin.env', db_password_env) }}"
  no_log: true

- name: Write the app's env file
  ansible.builtin.template:
    src: app.env.j2
    dest: /etc/app/app.env
    owner: root
    group: app # a dedicated group: only the app's service user is in it
    mode: "0640"
  diff: false
  no_log: true
```

```sh
bws run -- uv run ansible-playbook -i inventory/hosts.yml playbooks/site.yml --check --diff
```

Never `bws secret get` or `bws secret list`: both print values. Check that a secret is there without
printing it: `bws run -- 'test -n "$DB_APP_PASSWORD"'`. Pass the test as one quoted string: `bws run`
joins everything after `--` with spaces and runs it with `sh -c`, so the shell expands the name
and the value never reaches a process's arguments. `bws run -- sh -c '...'` nests a second shell
that receives the joined words as separate arguments, so the test fails every time.

`bws run` needs `BWS_ACCESS_TOKEN` in the environment of the shell that starts it; never write the
token to a file or the repository. The `bws-secrets` skill covers machine accounts and projects.
