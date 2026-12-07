# Pin by digest in production, and leave auto-update off

> Adapted from thetechgy/agent-engineering-baseline `.apm/skills/podman/references/quadlet-systemd.md` at commit `ed3984a` (MIT, Copyright (c) 2026 Travis McDade). Credit in `NOTICE.md`.

## Why

- A digest makes the deployed image reviewable and rollbackable through the repository; a tag can
  change under you.
- `AutoUpdate=` (or the `io.containers.autoupdate` label) pulls a new image on a timer. With a
  digest it has nothing to track, and with a tag it ships unreviewed images.
- `podman-auto-update.service` runs `podman image prune -f` after every run, even with no update,
  which can delete the image you would roll back to.
- Auto-update rolls back only when the restart fails; without `Notify=healthy` a broken
  container can still look started.
- A pinned digest without a bump process goes stale: the dependency bot or CI opens the bump.

## Wrong

```ini
Image=ghcr.io/example/api@sha256:<digest>
AutoUpdate=registry
```

## Right

```ini
# api.container, version 2.3.0
Image=ghcr.io/example/api@sha256:<digest>
```

Keep `podman-auto-update.timer` off for production units, and keep the previous digest until the
new one has passed its checks.
