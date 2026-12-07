# Gate readiness on a health check that tests the service

> Adapted from thetechgy/agent-engineering-baseline `.apm/skills/podman/references/quadlet-systemd.md` at commit `ed3984a` (MIT, Copyright (c) 2026 Travis McDade). Credit in `NOTICE.md`.

## Why

- A `.container` defaults to `Type=notify` with `--sdnotify=conmon`, which reports that the
  container started, not that the application is ready.
- `Notify=healthy` makes systemd wait for the first passing health check, so dependents start on
  a ready service and a failed rollout shows as a failed start.
- `After=` and `Requires=` order startup; they are not readiness.

## Wrong

```ini
HealthCmd=true
# no Notify=healthy: dependents start before the API can serve
```

## Right

```ini
HealthCmd=curl -fsS http://127.0.0.1:8080/healthz
HealthStartPeriod=30s
HealthOnFailure=kill
Notify=healthy

[Service]
Restart=on-failure
```

Use `Notify=true` only when the application itself sends `READY=1`. Test the failure path too: an
unhealthy instance must recover, not loop restarting.
