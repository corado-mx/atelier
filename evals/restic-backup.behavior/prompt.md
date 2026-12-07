---
description: 'Writes a backup runbook: restic from the upstream release with a checksum, secrets through bws run with no value printed or on a command line, scoped retention previewed before it runs, prune and check.'
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Our AlmaLinux 10.3 VPS needs off-site backups in Backblaze B2. There is no shell here, so only write the file.

- Back up `/srv/app/uploads` and a nightly dump of the Postgres database `orders`, which runs in the rootless Podman container `orders-db` (database user `orders`).
- B2 bucket `corado-backups`, repository folder `vps1`, region `us-west-004`. Other hosts will share the bucket later.
- The repository password and the B2 key ID and key live in Bitwarden Secrets Manager, project `vps1-backup`. `bws` is installed on the server and its machine token already reaches systemd units.
- Keep 7 daily, 5 weekly and 12 monthly snapshots, and the bucket must not keep growing.
- Run every night at 02:30 from systemd.
- restic is not installed on the server yet.

Write it all as one runbook, `backup/RUNBOOK.md`: installing restic, the job script, the systemd units, and how to turn the job on.
