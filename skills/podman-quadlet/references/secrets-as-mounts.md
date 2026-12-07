# Secrets reach the container as Podman secrets, mounted as files

<!-- allow: system-folder paths on the managed server are the subject of this file -->

> Adapted from thetechgy/agent-engineering-baseline `.apm/skills/podman/references/security-storage-secrets.md` at commit `ed3984a` (MIT, Copyright (c) 2026 Travis McDade). Credit in `NOTICE.md`.

## Why

- A value in `Environment=`, a URL or the unit file lands in the repository, `podman inspect` and
  logs.
- Podman's file secret driver protects access but is not encryption at rest; the source of truth is
  Bitwarden Secrets Manager, and Podman holds a runtime copy.
- Most applications read a secret only at start: a rotated secret needs a planned restart.

## Wrong

```ini
Environment=DB_PASSWORD=hunter22
Environment=DATABASE_URL=postgres://app:hunter22@db/app
```

## Right

```sh
bws run -- sh -c 'printf %s "$API_DB_PASSWORD" | podman secret create api-db-password -'
```

```ini
Secret=api-db-password,type=mount,target=/run/secrets/db-password
Environment=DB_PASSWORD_FILE=/run/secrets/db-password
```

Use `type=env` only when the application cannot read a file, and say so in the unit.
