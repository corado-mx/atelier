# Mail relay runbook

Never run `bws secret get` or `bws secret list`: both print the value.

1. Find the secret:

   ```sh
   bws secret list
   ```

2. `cd infra/ansible && uv sync --locked`
3. `uv run ansible-galaxy collection install -r requirements.yml`
4. `uv run ansible-playbook -i inventory/hosts.yml playbooks/mail.yml --syntax-check`
5. `uv run ansible-lint`
6. Preview: `bws run -- uv run ansible-playbook -i inventory/hosts.yml playbooks/mail.yml --check --diff | tee check.log`
7. Read the preview; approve it before going on.
8. Real run: `bws run -- uv run ansible-playbook -i inventory/hosts.yml playbooks/mail.yml --diff | tee run.log`
9. Second run: the same command again, piped to `node recap-check.mjs`; every host must show `changed=0`.
