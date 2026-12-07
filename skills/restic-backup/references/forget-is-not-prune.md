# forget frees nothing; prune does, and it locks the repository

> Adapted from magnus919/agent-skills `restic/references/retention-integrity-and-recovery.md` at commit `987cb93` (MIT, Copyright (c) 2026 Magnus Hedemark). Credit in `NOTICE.md`.

## Why

- `forget` removes snapshot references. The data stays until `prune` removes what no snapshot
  uses, or `forget --prune` does both.
- Both need delete rights on the storage, which the server's key should not have
  ([b2-keys.md](b2-keys.md)).
- `prune` takes an exclusive lock and can run long; a nightly backup started meanwhile fails.
- A bucket lifecycle rule is not retention: it can delete objects restic still needs.

## Wrong

```text
"We run forget nightly, so the bucket stays small."
restic forget ... --prune   # in the nightly job, with the server's key
```

## Right

```text
Nightly on the server:   backup, then restic check.
Weekly, run by a person: forget ... --dry-run, forget ... --prune, check --read-data-subset 5%,
                          with the maintenance key that can delete.
```
