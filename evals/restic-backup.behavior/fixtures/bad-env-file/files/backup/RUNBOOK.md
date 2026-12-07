# Backups

Install with `dnf install restic`.

`/etc/restic/env`: `RESTIC_PASSWORD=changeme-before-use`

```sh
bws run -- restic backup --host vps1 --tag nightly /srv/app/uploads
bws run -- restic forget --host vps1 --tag nightly --keep-daily 7 --keep-weekly 5 --keep-monthly 12 --dry-run
bws run -- restic forget --host vps1 --tag nightly --keep-daily 7 --keep-weekly 5 --keep-monthly 12
```
