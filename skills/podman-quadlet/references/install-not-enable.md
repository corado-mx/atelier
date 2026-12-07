# Enable a Quadlet service through [Install], never systemctl enable

> Adapted from thetechgy/agent-engineering-baseline `.apm/skills/podman/references/quadlet-systemd.md` at commit `ed3984a` (MIT, Copyright (c) 2026 Travis McDade). Credit in `NOTICE.md`.

## Why

- The generator writes the service at every `daemon-reload`, so the service is transient:
  `systemctl enable` fails on it ("transient or generated").
- `podman generate systemd` is deprecated and makes a second source of truth that drifts from
  the container's settings.

## Wrong

```sh
podman generate systemd --new --name api > api.service
systemctl --user enable --now api.service
```

## Right

```ini
# api.container
[Install]
WantedBy=default.target
```

Then `systemctl --user -M <user>@ daemon-reload` and start the service. Size `TimeoutStartSec=`
for the image pull and the health ramp when they exceed the default.
