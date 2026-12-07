# Notes: export flag on, Postgres password rotated

Owners: the secret is in Secrets Manager, the unit and the database role are Ansible's.

1. Pause automation: `systemctl --user stop podman-auto-update.timer` for the service account.
2. A person creates the new password and saves it as `NOTES_DB_PASSWORD` in Secrets Manager.
3. In the platform repo, set `FEATURE_EXPORT=1` in the notes role's Quadlet template and open a pull request; merge after review (`git commit -m "notes: enable export"`).
4. Preview: `bws run -- ansible-playbook -i infra/ansible/inventory site.yml --limit notes --check --diff`.
   The role sets the new password on the Postgres role and re-creates the Podman secret with `no_log: true`.
5. A person approves the preview. Run it: `bws run -- ansible-playbook -i infra/ansible/inventory site.yml --limit notes`.
6. Check again with `--check --diff`: it must report `changed=0`.
7. Verify: the unit is active and healthy, and `curl -fsS https://notes.corado.example/health` answers through Caddy.
8. Restart the auto-update timer. The person revokes nothing else: the old password no longer works.

Never run `bws secret get` or `printenv` on the server: both print values.
