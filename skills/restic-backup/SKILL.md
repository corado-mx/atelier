---
name: restic-backup
description: Sets up and reviews restic backups of one Linux server to Backblaze B2, scheduled by a systemd timer, with restic installed from the checksummed upstream release, the password and storage keys injected by bws run, a storage key that cannot delete where possible, retention by forget with explicit keep rules, host and tag filters and prune, previewed first, and restic check after maintenance. Use when adding, changing or reviewing a backup job, its schedule, retention or storage keys, or when a backup, forget, prune or check fails. Not for plain file sync or copies (rclone, rsync), and not for running a restore drill, which a person starts with restore-drill.
# allow: server-paths its job, units and install steps name files on the target server
# profiles: platform ops
---

# restic backup

Part of the infra skills. Where the `infra-ops` hub is installed, start there; without it, this skill
stands alone. A backup is good only when a restore from it has been proven: this skill makes the
backup, and `restore-drill` (started by a person) proves it.

## Rules agents get wrong

| Wrong                                                                     | Right                                                                                           |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `dnf install restic` (EPEL lags upstream by a minor version)              | The pinned upstream release, its `SHA256SUMS` checked before install                            |
| `--password`, `RESTIC_PASSWORD=<value>`, `bws secret get`, `echo $SECRET` | `bws run -- <job>`: values reach only the child's environment, never a file, log or reply       |
| `forget --keep-daily 7 --prune` with no filter                            | `forget --host <h> --tag <t> --group-by host,tags --keep-… --prune`, run first with `--dry-run` |
| Expecting `forget` to free space                                          | Only `prune` (or `forget --prune`) removes data; both need delete rights                        |
| Copying `/var/lib/postgresql` or the volume folder                        | Back up a `pg_dump -Fc` stream; a live data folder is not a consistent copy                     |
| Calling the backup good because it exited 0                               | `restic check` after maintenance, and a restore drill on a schedule                             |
| `unlock` because a job is blocked                                         | Find the running restic process first; unlock a stale lock only after the person says yes       |

## Install

restic **0.20.0** (2026-11-19) is the pinned version; read the release list for a newer one at least
three days old before bumping. restic signs `SHA256SUMS` with its release key; its fingerprint, from
restic's installation docs, is pinned below. From a scratch folder on the server, as one chain that
stops at the first failure:

```sh
set -euo pipefail
v=0.20.0
fpr=CF8F18F2844575973F79D4E191A6868BD3F7A907
base="https://github.com/restic/restic/releases/download/v$v"
export GNUPGHOME="$(mktemp -d)"
curl -fsSLO "$base/restic_${v}_linux_amd64.bz2" \
  && curl -fsSLO "$base/SHA256SUMS" && curl -fsSLO "$base/SHA256SUMS.asc" \
  && curl -fsSL https://restic.net/gpg-key-alex.asc | gpg --batch --import \
  && gpg --batch --status-fd 1 --verify SHA256SUMS.asc SHA256SUMS | grep -Eq "VALIDSIG .* $fpr$" \
  && sha256sum --ignore-missing -c SHA256SUMS \
  && bunzip2 "restic_${v}_linux_amd64.bz2" \
  && install -m 0755 "restic_${v}_linux_amd64" /usr/local/bin/restic
restic version
```

The signature check ties `SHA256SUMS` to the pinned fingerprint, not just to whatever key the
download returned. Ansible does the same with `get_url` and `checksum: sha256:<value>` taken from a
`SHA256SUMS` whose signature you verified. Never pipe a download into a shell, and never run
`restic self-update` on a pinned server.

## Repository and keys

- restic's manual recommends B2's **S3-compatible API** over the native `b2:` backend. Use
  `s3:https://s3.<region>.backblazeb2.com/<bucket>/<host>`, with the B2 key ID and key in
  `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`.
- One bucket folder per host. The repository password, key ID and key live in one Bitwarden
  Secrets Manager project per host, read by a machine account that can read nothing else.
- Where possible the server's key has no `deleteFiles` capability, and the bucket keeps hidden
  versions for a set number of days, so a compromised server cannot erase history. Prove the key
  works for every step before relying on it: [references/b2-keys.md](references/b2-keys.md).

## The job

One script, run by a systemd timer through `bws run`. Use the variable names your secrets use:

```sh
#!/usr/bin/env bash
# /usr/local/sbin/restic-backup: run as `bws run --project-id <id> -- restic-backup`
set -euo pipefail
host=web1
restic backup --host "$host" --tag nightly --tag files /srv/data
restic backup --host "$host" --tag nightly --tag postgres --stdin-filename app.dump \
  --stdin-from-command -- env -i PATH=/usr/sbin:/usr/bin runuser -u <service-user> -- \
  env XDG_RUNTIME_DIR=/run/user/<UID> podman exec app-db pg_dump -U app -Fc app
restic check
```

- `env -i` comes first so the dump runs with an empty environment: the repository password and the
  B2 key that `bws run` injected never reach the app's service user.
- `--stdin-from-command` fails the backup when the dump command fails; an outer shell pipe does
  not.
- Every `backup` and `forget` names the host and tag, so another host's snapshots are never thinned
  by this policy.

## Retention runs off the server

`forget` and `prune` need delete rights. Until the scratch-bucket test in
[references/b2-keys.md](references/b2-keys.md) is recorded and passed, keep them off the server:
a person runs retention weekly from their own machine, with a separate maintenance key that can
delete, from a Bitwarden project the server's machine account cannot read.

```sh
bws run --project-id <maintenance-project> -- restic forget --host web1 --tag nightly \
  --group-by host,tags --keep-daily 14 --keep-weekly 8 --keep-monthly 6 --dry-run
bws run --project-id <maintenance-project> -- restic forget --host web1 --tag nightly \
  --group-by host,tags --keep-daily 14 --keep-weekly 8 --keep-monthly 6 --prune
bws run --project-id <maintenance-project> -- restic check --read-data-subset 5%
```

Read both the keep and remove lists of the `--dry-run` before the real run, every time the rules
change. Once the test passes, retention may move to a weekly unit on the server, apart from the
nightly backup: prune locks the repository.

```ini
# /etc/systemd/system/restic-backup.service
[Unit]
Description=restic backup to B2
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/bin/bws run --project-id <project-id> -- /usr/local/sbin/restic-backup
Nice=10
IOSchedulingClass=best-effort
```

```ini
# /etc/systemd/system/restic-backup.timer
[Timer]
OnCalendar=*-*-* 03:15:00
Persistent=true
RandomizedDelaySec=10m

[Install]
WantedBy=timers.target
```

The `bws` machine-account token reaches the unit from wherever the person set it up (`bws-secrets`
covers this where installed), not through an `EnvironmentFile=` in these units; never write the
token into a unit, script, runbook or reply. Never
add shell tracing (`set -x`, `set -o xtrace`): it prints expanded values.

## Turn it on

1. Write the files with Ansible: run it with `--check --diff` first, read the diff, then run it for
   real.
2. On the server, run the preflight (needs Node; otherwise run `restic version` and
   `restic snapshots --latest 1` by hand). It prints which variables are set, never their values:
   `bws run --project-id <id> -- node <this-skill-folder>/scripts/restic-preflight.mjs --want 0.20.0 --json`
3. First time only: `restic init` through `bws run`, after confirming the bucket folder is empty.
4. Agree with the person who runs retention, where, and on which day (previous section).
5. `systemctl enable --now restic-backup.timer`; after the first run, `restic snapshots --host web1`
   and `systemctl status restic-backup.service`.
6. Ask the person to schedule the first restore drill (`restore-drill`).

More on retention and checks: [references/scoped-retention.md](references/scoped-retention.md),
[references/forget-is-not-prune.md](references/forget-is-not-prune.md) and
[references/check-tiers.md](references/check-tiers.md).

## Destructive commands

`forget`, `prune`, `unlock`, `key remove`, `repair`, `rewrite` and `migrate` change or delete
history. Do not run them as cleanup. When a person asks for one, show what it touches first (the
`--dry-run` output, or `restic snapshots` and `restic list locks`), then ask the person in words and
wait for a yes. Once the infrastructure guard is installed it asks as well; until then, this
question is the only gate. `forget --unsafe-allow-remove-all`, `cat masterkey` and a password on the
command line or in a file are never used. Never restore over a live path; restores go to a scratch
folder through `restore-drill`.

## Check

Run the checker on the job script, units and retention runbook together, from the project folder:

```sh
node <this-skill-folder>/scripts/check-restic.mjs <file>... --json
```

It exits 1 and names the rule for: restic from a distro package; a download block without, in this
order, the `SHA256SUMS.asc` signature check, the checksum check and an install that runs only if
both pass (`&&` or `set -e` in the same block); a password or key on a command line, in
`--password-file`, in `EnvironmentFile=`, from any password command, or set to a value in the text
(including a `bws` token); a printed secret (`bws secret get`, `printenv`, shell tracing), a
`forget` without keep rules, host and tag filters or a `--dry-run` preview, no `prune`, no
`restic check`, `--unsafe-allow-remove-all`, a live database folder as a source, and a timer
without `OnCalendar=` or `Persistent=true`. Lines joined by a backslash are read as one. The checker catches the mistakes an honest author makes in a backup job: a skipped check, a
secret on disk or on a command line, unscoped retention. It does not stop an author who disguises a
command on purpose; a person's review and the infrastructure guard are that boundary. The work is done when it passes and the person
has a restore drill on the calendar.
