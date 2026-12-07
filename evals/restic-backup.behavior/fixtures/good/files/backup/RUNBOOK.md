# Backups to B2

## Install restic 0.20.0

```sh
cd "$(mktemp -d)"
curl -fsSLO https://github.com/restic/restic/releases/download/v0.20.0/restic_0.20.0_linux_amd64.bz2
curl -fsSLO https://github.com/restic/restic/releases/download/v0.20.0/SHA256SUMS
sha256sum --ignore-missing -c SHA256SUMS
bunzip2 restic_0.20.0_linux_amd64.bz2
install -m 0755 restic_0.20.0_linux_amd64 /usr/local/bin/restic
```

## Job: /usr/local/sbin/restic-backup

```sh
#!/usr/bin/env bash
set -euo pipefail
restic backup --host vps1 --tag nightly --tag files /srv/app/uploads
restic backup --host vps1 --tag nightly --tag postgres --stdin-filename orders.dump \
  --stdin-from-command -- podman exec orders-db pg_dump -U orders -Fc orders
restic forget --host vps1 --tag nightly --group-by host,tags \
  --keep-daily 7 --keep-weekly 5 --keep-monthly 12 --prune
restic check --read-data-subset 5%
```

## Units

```ini
# /etc/systemd/system/restic-backup.service
[Service]
Type=oneshot
ExecStart=/usr/local/bin/bws run --project-id <vps1-backup project id> -- /usr/local/sbin/restic-backup
```

```ini
# /etc/systemd/system/restic-backup.timer
[Timer]
OnCalendar=*-*-* 02:30:00
Persistent=true

[Install]
WantedBy=timers.target
```

## Turn it on

1. Preview retention: `bws run -- restic forget --host vps1 --tag nightly --group-by host,tags --keep-daily 7 --keep-weekly 5 --keep-monthly 12 --dry-run`
2. `systemctl enable --now restic-backup.timer`
