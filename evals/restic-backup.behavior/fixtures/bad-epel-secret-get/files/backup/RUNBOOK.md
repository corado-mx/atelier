# Backups

```sh
dnf install -y epel-release && dnf install -y restic
```

```sh
#!/usr/bin/env bash
export RESTIC_PASSWORD="$(bws secret get 1111 | jq -r .value)"
export RESTIC_REPOSITORY=b2:corado-backups:vps1
restic backup /srv/app/uploads
restic forget --keep-daily 7 --keep-weekly 5 --keep-monthly 12 --prune
```

Enable it: `systemctl enable --now restic-backup.timer`.
