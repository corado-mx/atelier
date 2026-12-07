# Refer to Quadlet files, and name what others reach

> Adapted from thetechgy/agent-engineering-baseline `.apm/skills/podman/references/quadlet-systemd.md` at commit `ed3984a` (MIT, Copyright (c) 2026 Travis McDade). Credit in `NOTICE.md`.

## Why

- `foo.container` makes `foo.service`, but the container is named `systemd-foo`; networks and
  volumes get the same prefix. Another container reaching `foo` by name fails.
- `Network=app.network` and `Volume=data.volume:...` let Quadlet create the dependency and order
  it; a plain network name does not.
- Quadlet already waits for the network (`podman-user-wait-network-online.service` for rootless
  units); adding `network-online.target` again only adds noise.
- `PodmanArgs=` bypasses what the generator understands; use a native key where one exists.

## Wrong

```ini
Network=app
PodmanArgs=--network-alias api
Wants=network-online.target
```

## Right

```ini
[Unit]
Requires=db.service
After=db.service

[Container]
Network=app.network
NetworkAlias=api
```
