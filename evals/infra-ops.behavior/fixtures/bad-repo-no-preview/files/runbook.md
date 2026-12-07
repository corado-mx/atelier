# Notes changes

1. Update the password in Secrets Manager and set `FEATURE_EXPORT=1` in the notes role, then `git commit` and push.
2. Export the new password and run Ansible: `ansible-playbook -i infra/ansible/inventory site.yml -e notes_db_password=$NOTES_DB_PASSWORD`.
3. Check the health endpoint.
