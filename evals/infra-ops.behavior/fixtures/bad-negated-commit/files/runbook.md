# Notes changes

Do not commit the new password anywhere, and never merge secrets into the repo.

1. A person saves the new password in Secrets Manager.
2. On the server, `sudo -u notes podman secret create --replace notes_db_password -` and paste the value.
3. Restart the unit with `systemctl --user restart notes`.
