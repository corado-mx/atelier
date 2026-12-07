# Retention and integrity checks

> Adapted from magnus919/agent-skills `restic/references/retention-integrity-and-recovery.md` at commit
> `987cb93` (MIT, Copyright (c) 2026 Magnus Hedemark): host and tag filters added, the restore part moved
> to `restore-drill`. Credit in `NOTICE.md`.

Use this reference for snapshot lifecycle and repository health.

## Retention is a policy, not a command fragment

First define the recovery window by source class. A common pattern retains a mix of recent, daily, weekly, monthly, and yearly snapshots, grouped by host, path, and tags. The exact values depend on recovery requirements, legal constraints, storage cost, and how independently each source class must be retained.

Preview a policy before deleting anything:

```sh
restic forget --dry-run --host web1 --tag nightly \
  --keep-daily 14 --keep-weekly 8 --keep-monthly 6 \
  --group-by host,tags
```

`--host` and `--tag` limit which snapshots the policy may touch; without them, one host's job
thins every host's snapshots in a shared repository. The `--group-by` fields are part of the policy. Omitting them or changing their order/scope can make a policy operate on a broader snapshot population than intended. Review both the keep and remove sets before running the same command without `--dry-run`.

## Forget versus prune

`forget` deletes snapshot references. The data that is no longer referenced may remain in the repository. `prune` identifies and removes that unreferenced data, which can be expensive and locks the repository while it runs. `forget --prune` combines both when snapshots were removed.

Operational consequences:

- Schedule prune separately from frequent backups unless its duration and lock behavior are known.
- Run `restic check` after pruning, as the restic manual recommends.
- Do not promise storage reclamation merely because `forget` ran.
- Do not confuse provider lifecycle deletion with restic retention. A provider lifecycle rule can remove objects restic still needs.

## Integrity verification tiers

| Tier           | Command                              | What it demonstrates                                                                           |
| -------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Metadata       | `restic check`                       | Repository metadata and structure can be read and validated                                    |
| Sampled data   | `restic check --read-data-subset=5%` | A bounded sample of repository pack data can be read and verified                              |
| Full data      | `restic check --read-data`           | All repository pack data can be read and verified                                              |
| Recovery drill | `restore` to a separate target       | Snapshot selection, decryption, extraction, filesystem write, and human/application inspection |

The first three are important but none proves that the intended source data or application will recover correctly. A restore drill does. Run it periodically, rotate snapshots/tags tested, and record the command, target, selected snapshot, validation result, duration, and limitations.

## Restores

Restores and drills belong to `restore-drill`, which a person starts: restore to a separate empty
scratch folder, never over a live path, then check the data and record the result.

## Sources

- Snapshot removal, prune behavior, locks, and post-prune check: https://restic.readthedocs.io/en/stable/060_forget.html (accessed 2026-07-15)
- Snapshot listing and filters: https://restic.readthedocs.io/en/stable/045_working_with_repos.html (accessed 2026-07-15)
- Restore selection, include/exclude behavior, and in-place restore cautions: https://restic.readthedocs.io/en/stable/050_restore.html (accessed 2026-07-15)
- `check` options: https://restic.readthedocs.io/en/stable/045_working_with_repos.html#checking-integrity (accessed 2026-07-15)
