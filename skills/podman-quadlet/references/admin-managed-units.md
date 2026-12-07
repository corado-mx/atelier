# Ansible owns the units; the service user runs them

<!-- allow: system-folder paths on the managed server are the subject of this file -->

> Adapted from thetechgy/agent-engineering-baseline `.apm/skills/podman/references/quadlet-systemd.md` at commit `ed3984a` (MIT, Copyright (c) 2026 Travis McDade). Credit in `NOTICE.md`.

Rootless units live where the service user cannot edit them, so the repository stays the source of
truth.

## Why

- Rootless Quadlet searches, in order: `$XDG_RUNTIME_DIR/containers/systemd/`,
  `$XDG_CONFIG_HOME/containers/systemd/`, then `/etc/containers/systemd/users/` and
  `/etc/containers/systemd/users/<UID>/`, then the same under `/usr/share/containers/systemd/`. All are
  searched recursively, and the first file with a given name wins.
- Admin-owned units are change control, not containment: the service user can still shadow a unit
  by putting a file with the same name in its own config folder, or run Podman directly. Watch the
  user-controlled paths if shadowing matters.
- `User=` in `[Service]` does not make a system unit rootless; Podman needs the unit in the user's
  search path.
- A rootless user's services start at boot only with linger on.

## Wrong

```text
$XDG_CONFIG_HOME/containers/systemd/api.container   hand-written by the service user
[Service] User=svc                                   in a system unit
```

## Right

```text
/etc/containers/systemd/users/<UID>/api.container   written by Ansible, owned by root
loginctl enable-linger svc
systemctl --user -M svc@ daemon-reload
```

`podman quadlet install` writes to the user's own config folder, so it does not give this model;
ship the files with Ansible instead.
