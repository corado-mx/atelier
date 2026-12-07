# Named volumes for data, and an application-aware backup

<!-- allow: system-folder paths on the managed server are the subject of this file -->

> Adapted from thetechgy/agent-engineering-baseline `.apm/skills/podman/references/security-storage-secrets.md` at commit `ed3984a` (MIT, Copyright (c) 2026 Travis McDade). Credit in `NOTICE.md`.

## Why

- A named volume keeps Podman-managed data apart from configuration the repository owns; a bind
  mount suits files Ansible writes, mounted read-only.
- Copying a live database's files does not give a consistent backup.
- A volume nobody has restored is not a backup.

## Wrong

```text
restic backup <service-user home>/.local/share/containers/storage/volumes/db-data
```

## Right

```text
db.container: Volume=db-data.volume:/var/lib/postgresql/data:Z
backup:       pg_dump -Fc streamed into restic (restic-backup)
proof:        a restore drill a person starts (restore-drill)
```
