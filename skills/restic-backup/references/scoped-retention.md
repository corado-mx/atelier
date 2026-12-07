# Scope retention to one host and tag, and preview it first

> Adapted from magnus919/agent-skills `restic/references/retention-integrity-and-recovery.md` at commit `987cb93` (MIT, Copyright (c) 2026 Magnus Hedemark). Credit in `NOTICE.md`.

## Why

- `forget` with keep rules and no filter applies to every snapshot in the repository; in a shared
  bucket, one host's job thins every host's history.
- `--group-by` decides which snapshots compete for the same keep slots; the default
  (`host,paths`) splits a policy when a path changes.
- Only the `--dry-run` output shows which snapshots a rule removes; the rule text does not.

## Wrong

```sh
restic forget --keep-daily 7 --keep-weekly 4 --prune
```

## Right

```sh
restic forget --host web1 --tag nightly --group-by host,tags \
  --keep-daily 14 --keep-weekly 8 --keep-monthly 6 --dry-run
# read the keep and remove lists, then the same command without --dry-run, plus --prune
```

Preview again every time a keep rule, a tag or the grouping changes.
