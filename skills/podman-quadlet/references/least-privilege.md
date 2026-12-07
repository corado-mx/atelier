# Start each container from least privilege

<!-- allow: system-folder paths on the managed server are the subject of this file -->

> Adapted from thetechgy/agent-engineering-baseline `.apm/skills/podman/references/security-storage-secrets.md` at commit `ed3984a` (MIT, Copyright (c) 2026 Travis McDade). Credit in `NOTICE.md`.

## Why

- Rootless limits what an escape gains, but the container still shares the host kernel and the
  service user owns valuable data.
- Quadlet defaults `NoNewPrivileges` to false, and the image's capability set is broader than most
  services need.
- Disabling SELinux labels, seccomp or using `--privileged` to fix a permission error removes
  several defences at once.
- The Podman API socket runs code as its user; mounting it into a container hands that over.

## Wrong

```ini
PodmanArgs=--privileged
SecurityLabelDisable=true
Volume=/run/user/1001/podman/podman.sock:/var/run/docker.sock
```

## Right

```ini
NoNewPrivileges=true
DropCapability=all
# AddCapability= only what the service proves it needs, each with a comment
ReadOnly=true
Volume=api-data.volume:/var/lib/api:Z
Memory=512m
PidsLimit=256
```

Fix mount errors with ownership and the `:Z` (one container) or `:z` (shared) label, never by
turning SELinux off. Test `ReadOnly=true` before shipping it; many services need `Tmpfs=` paths.
