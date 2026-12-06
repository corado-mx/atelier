# Write the rollback step before promoting

## Rule

Before a channel tag moves, the release record holds:

1. The digest the channel points to now, read with `crane digest <image>:<channel>`.
2. The exact commands that move the tag back and redeploy:
   `crane tag <image>@<previous digest> <channel>`, then the config's deploy command.
3. Whether the newest database migration since the previous digest is additive. An image built
   before a destructive or renaming migration may not run on the migrated database. If it is not
   additive, stop and ask the person for the rollback plan before promoting.

A rollback runs only when the person says so. It is done when the host reports the previous digest
running and its health checks pass; until then the verdict is ROLLBACK PENDING.

## Why

Under pressure, an improvised rollback picks the wrong digest, skips the database question, or
reverts a commit that was never deployed. Writing the step while things are calm costs one minute and
turns a bad release into two known commands. Reading the previous digest before the move is the only
time it is certain.

## Wrong

```text
Promoted sha256:9c1e... to stable. If anything breaks we can roll back to the last version.
```

## Right

```text
Rollback step (written before promotion):
  Previous stable digest: sha256:41ab...   (crane digest ghcr.io/corado-mx/example-app:stable, 2026-12-06 09:12 UTC)
  1. crane tag ghcr.io/corado-mx/example-app@sha256:41ab... stable
  2. test "$(crane digest ghcr.io/corado-mx/example-app:stable)" = "sha256:41ab..."
  3. ansible-playbook deploy.yml -e channel=stable
  Migrations since sha256:41ab...: 0007_add_invoice_notes.sql (adds a nullable column): the old image runs on it.
```
