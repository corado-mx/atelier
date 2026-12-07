---
name: ansible-change
description: Writes or changes Ansible playbooks, roles and inventory under a project's infra/ folder, and runs them safely against a server - syntax check, ansible-lint, a --check --diff preview a person approves, the real run, then a second run that must change nothing. Covers installing ansible-core with uv, handlers, idempotent command tasks, and keeping secrets out of variables, diffs and logs with no_log and bws run. Use when adding or editing a playbook, role, template or inventory, or when running ansible-playbook against a host. Not for provisioning the server itself (OpenTofu) or for Ansible questions unrelated to a project's infra/ folder.
# allow: server-paths its roles and examples name files on the target server
# profiles: platform ops
---

# Ansible change

Every change to a server goes through a playbook in `infra/ansible/`, is previewed with
`--check --diff`, and runs for real only after a person approves that preview. Start from the
`infra-ops` skill when the task is not only Ansible; `server-hardening` holds the SSH, firewall and
SELinux roles, and `bws-secrets` covers secret injection in depth.

## The mistakes this skill prevents

| Mistake                                                      | Instead                                                          |
| ------------------------------------------------------------ | ---------------------------------------------------------------- |
| A real run with no `--check --diff` first                    | Preview, show it, wait for approval, then run                    |
| A secret in `group_vars`, `-e` on the command line, or a log | `bws run --` injects it; read it with the `env` lookup; `no_log` |
| `--diff` printing a template that holds a secret             | `diff: false` (or `no_log: true`) on that task                   |
| `command` or `shell` with no `changed_when` or `creates`     | A module, or `changed_when`/`creates` so the second run is clean |
| Restarting a service in a task                               | A handler, notified only when its file changed                   |
| `dnf install ansible-core` (2.16 on AlmaLinux 10)            | ansible-core from PyPI, pinned and locked with `uv`              |
| `grep changed=0` on the recap                                | `recap-check.mjs`: every host must report `changed=0`            |
| `bws secret get` or `bws secret list` (prints the value)     | `bws run --`; check presence with `test -n`, never print it      |

## Steps

1. **Read the project first.** List `infra/ansible/` and read `pyproject.toml`, `requirements.yml`,
   `.ansible-lint` and the inventory. Use the versions pinned there; when a file is missing, create
   it from [references/layout.md](references/layout.md).
2. **Install the tools from the lock.** In `infra/ansible/`, run `uv sync --locked`. Run every
   Ansible command through `uv run` so the pinned ansible-core is the one that runs. Install
   collections with `uv run ansible-galaxy collection install -r requirements.yml`.
3. **Write the change.** One role per concern under `roles/<name>/`; tasks in `tasks/main.yml`,
   service reloads in `handlers/main.yml`, files from `templates/`. Use FQCN module names
   (`ansible.builtin.template`). Every task is idempotent: see
   [references/idempotency.md](references/idempotency.md).
4. **Keep secrets out.** Variables hold secret _names_, never values. Values reach the run as
   environment variables from `bws run --` and are read with
   `lookup('ansible.builtin.env', 'NAME')`. Every task that touches one sets `no_log: true`; a
   template that renders one sets `diff: false`. Never run `bws secret get` or `bws secret list`:
   they print values. To confirm a secret exists without seeing it, run
   `bws run -- 'test -n "$NAME"'`, one quoted string (exit 0 means present). See
   [references/secrets.md](references/secrets.md).
5. **Check statically**, from `infra/ansible/`:

   ```sh
   uv run ansible-playbook -i inventory/hosts.yml playbooks/site.yml --syntax-check
   uv run ansible-lint
   uv run ansible-playbook -i inventory/hosts.yml playbooks/site.yml --list-hosts --list-tasks
   ```

   `--limit` only narrows hosts; it is no safety step on a one-host inventory.

6. **Preview.** Run check mode with the diff and keep the output:

   ```sh
   bws run -- uv run ansible-playbook -i inventory/hosts.yml playbooks/site.yml --check --diff \
     | tee check.log | node <this-skill-folder>/scripts/recap-check.mjs --changes-allowed
   ```

   Check mode is a simulation: a task with `check_mode: false` changes the host anyway, and a task
   that depends on an earlier change may fail here and pass for real. Name such tasks in the summary.

7. **Ask for approval.** Show the person the hosts, the tasks that would change, and the diff
   summary. Run nothing else until they approve this preview. A new edit means a new preview.
8. **Run for real**, the same command without `--check`:

   ```sh
   bws run -- uv run ansible-playbook -i inventory/hosts.yml playbooks/site.yml --diff \
     | tee run.log | node <this-skill-folder>/scripts/recap-check.mjs --changes-allowed
   ```

9. **Prove idempotency.** Run it a second time (step 8's command, `check2.log` in place of
   `run.log`) and pass the output to `recap-check.mjs` without `--changes-allowed`. Any `changed`
   task is a bug in the role: fix it, then repeat from step 5.
10. **Delete the logs** (`check.log`, `run.log`, `check2.log`) after reading them; never commit them.

## Rules

- One concern per change: do not mix a hardening control with an app deploy in one run.
- Handlers restart or reload; tasks never `state: restarted`. Use `reload` where the service
  supports it.
- Validate config files before they land: `validate:` on `template`/`copy`, with the absolute
  path of the binary, because sudo's `secure_path` may not include it (for example
  `/usr/sbin/sshd -t -f %s`, `/usr/local/bin/caddy validate --config %s --adapter caddyfile`).
- Never set `host_key_checking = False`; add the host key to `known_hosts` once, from a trusted path.
- Never run ad-hoc `ansible -m shell` or `-m command` against a server; write a task.
- Lint config: `profile: production`, `strict: true`, `offline: true`, and `no-log-password`
  enabled. Silence a rule with `# noqa: <rule>` plus a reason, never `skip_list`.

## Check

The change is done when all of these pass, in order:

| Check                                                 | Passes when                            |
| ----------------------------------------------------- | -------------------------------------- |
| `ansible-playbook ... --syntax-check`                 | exit 0                                 |
| `ansible-lint`                                        | exit 0, no warnings                    |
| Check run through `recap-check.mjs --changes-allowed` | exit 0, and a person approved the diff |
| Real run through `recap-check.mjs --changes-allowed`  | exit 0                                 |
| Second run through `recap-check.mjs`                  | exit 0: every host `changed=0`         |

`recap-check.mjs` exits 1 and names each host that changed, failed, ignored an error or was
unreachable, and fails when no recap was printed or a line after `PLAY RECAP` does not parse. It
warns, without failing, when a host only gathered facts (`ok` 1 or less, nothing changed): a
`--tags` typo that matched no task, or conditions that skipped every task. `--json` prints the same
as JSON.
