# Check the repository in tiers; only a restore proves recovery

> Adapted from magnus919/agent-skills `restic/references/retention-integrity-and-recovery.md` at commit `987cb93` (MIT, Copyright (c) 2026 Magnus Hedemark). Credit in `NOTICE.md`.

## Why

- `restic check` reads metadata only; it misses damaged pack data.
- Reading all data every night costs download fees and time; a rotating sample catches rot at a
  fraction of it.
- None of the checks proves the application comes back; a restore drill does.

## Wrong

```text
Backup exit code 0, so the backup is good.
```

## Right

| Tier         | Command                              | When                                   |
| ------------ | ------------------------------------ | -------------------------------------- |
| Metadata     | `restic check`                       | After every backup and every prune     |
| Sampled data | `restic check --read-data-subset 5%` | Weekly, with retention                 |
| Full data    | `restic check --read-data`           | Quarterly, or after a storage incident |
| Recovery     | a restore drill (`restore-drill`)    | Quarterly, started by a person         |
