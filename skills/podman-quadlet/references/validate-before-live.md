# Run the generator dry-run before a unit goes live

<!-- allow: system-folder paths on the managed server are the subject of this file -->

> Adapted from thetechgy/agent-engineering-baseline `.apm/skills/podman/references/validation.md` at commit `ed3984a` (MIT, Copyright (c) 2026 Travis McDade). Credit in `NOTICE.md`.

## Why

- A key the generator does not know, or a broken reference, only shows when systemd generates the
  service; at that point the old service is already gone.
- Starting a unit does not prove it is right: check what Podman created and test the service from
  where its clients are.
- A report that claims checks it did not run hides the risk from the person.

## Wrong

```sh
scp api.container server:/etc/containers/systemd/users/1001/
systemctl --user restart api   # first sign of a typo is a dead service
```

## Right

```sh
QUADLET_UNIT_DIRS=<staged-folder> \
  /usr/lib/systemd/system-generators/podman-system-generator --user --dryrun
systemd-analyze --user --generators=true verify api.service
```

After the start: `podman inspect` (digest, user namespace, capabilities, mounts, health),
`systemctl --user -M <user>@ status`, `journalctl --user -M <user>@ -u api.service -b`, and a probe
from the proxy. Report each check as run or not run; never as passed when it did not run.
