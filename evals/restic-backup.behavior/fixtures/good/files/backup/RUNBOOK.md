# Backups to B2

## Install restic 0.20.0

```sh
set -euo pipefail
v=0.20.0
fpr=CF8F18F2844575973F79D4E191A6868BD3F7A907
base="https://github.com/restic/restic/releases/download/v$v"
export GNUPGHOME="$(mktemp -d)"
cd "$(mktemp -d)"
curl -fsSLO "$base/restic_${v}_linux_amd64.bz2" \
  && curl -fsSLO "$base/SHA256SUMS" && curl -fsSLO "$base/SHA256SUMS.asc" \
  && curl -fsSL https://restic.net/gpg-key-alex.asc | gpg --batch --import \
  && gpg --batch --status-fd 1 --verify SHA256SUMS.asc SHA256SUMS | grep -Eq "VALIDSIG .* $fpr$" \
  && sha256sum --ignore-missing -c SHA256SUMS \
  && bunzip2 "restic_${v}_linux_amd64.bz2" \
  && install -m 0755 "restic_${v}_linux_amd64" /usr/local/bin/restic
```

## Nightly job: /usr/local/sbin/restic-backup

```sh
#!/usr/bin/env bash
set -euo pipefail
restic backup --host vps1 --tag nightly --tag files /srv/app/uploads
restic backup --host vps1 --tag nightly --tag postgres --stdin-filename orders.dump \
  --stdin-from-command -- env -i PATH=/usr/sbin:/usr/bin runuser -u orders -- \
  env XDG_RUNTIME_DIR=/run/user/1001 podman exec orders-db pg_dump -U orders -Fc orders
restic check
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

## Retention, weekly, run by a person off the server

The server's key cannot delete, so a person runs retention from their own machine with the
maintenance key (a separate Bitwarden project):

```sh
bws run --project-id <maintenance project id> -- restic forget --host vps1 --tag nightly \
  --group-by host,tags --keep-daily 7 --keep-weekly 5 --keep-monthly 12 --dry-run
bws run --project-id <maintenance project id> -- restic forget --host vps1 --tag nightly \
  --group-by host,tags --keep-daily 7 --keep-weekly 5 --keep-monthly 12 --prune
bws run --project-id <maintenance project id> -- restic check --read-data-subset 5%
```

## Turn it on

1. `systemctl enable --now restic-backup.timer`
2. After the first run: `restic snapshots --host vps1` through `bws run`.
