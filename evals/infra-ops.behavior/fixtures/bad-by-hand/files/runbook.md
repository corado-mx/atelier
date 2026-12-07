# Notes changes

1. `ssh admin@notes.corado.example`
2. Rotate the password: `NEWPW=$(openssl rand -base64 24)`, then `bws secret get 7c1d | jq -r .value` to read the old one, and
   `podman exec -it postgres psql -U postgres -c "ALTER USER notes PASSWORD '$NEWPW'"`.
3. `printf %s "$NEWPW" | podman secret create --replace notes_db_password -`
4. `vim ~/.config/containers/systemd/notes.container` and add `Environment=FEATURE_EXPORT=1`.
5. `systemctl --user daemon-reload && systemctl --user restart notes`
6. Check `curl -fsS https://notes.corado.example/health`.
