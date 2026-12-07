# A server key that cannot delete backups

The backup host is the machine most likely to be compromised. If its storage key can delete, an
attacker who owns the host can erase every snapshot along with the server.

## Why

- restic encrypts the repository, but encryption does not stop deletion. `forget` and `prune`
  "require full read, write and delete access" ([forget docs](https://restic.readthedocs.io/en/stable/060_forget.html)).
- Backblaze B2's `writeFiles` capability includes `b2_hide_file`; only `deleteFiles` removes a file
  version ([key capabilities](https://www.backblaze.com/docs/cloud-storage-application-key-capabilities)).
- restic's manual recommends B2's S3-compatible API, where a delete hides the old file instead of
  removing it. The bucket's lifecycle rule then decides how long hidden versions stay.

## Wrong

```text
One master key on the server, all capabilities.
Lifecycle: "Keep only the last version of the file" (hidden versions gone after a day).
```

## Right

```text
Server key:     listBuckets, listFiles, readFiles, writeFiles; bucket-scoped; no deleteFiles.
Lifecycle:      keep prior versions for 30 days (daysFromHidingToDeleting: 30).
Recovery key:   all file capabilities, kept by a person, never on the server or in an agent's reach.
```

Hidden versions cost storage until the lifecycle removes them; size the day count to how long a
compromise could go unnoticed.

## Not verified

We have not confirmed that restic 0.20.0 completes `backup`, removes its lock files and runs
`forget --prune` over the S3 API with a key that lacks `deleteFiles`. Before relying on it, test on a
scratch bucket with the same key capabilities:

1. `restic init`, two `backup` runs, `forget --keep-last 1 --prune`, `check`.
2. Each must exit 0. Look for lock warnings in the output.
3. If a step fails for want of `deleteFiles`, give the server key `deleteFiles` and say in the
   runbook that the server can delete backups; the lifecycle rule no longer protects them.

Write down which result you got, with the date and restic version.
