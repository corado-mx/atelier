---
name: podman-quadlet
description: Writes, reviews and validates Podman Quadlet units (.container, .volume, .network) for long-running services on one Linux server, rootless by default, with images pinned by digest, auto-update off in production, health-gated readiness, Podman secrets and the generator dry-run before anything goes live. Use when adding or changing a containerized service that systemd runs, moving a compose file to systemd services, choosing rootless or rootful, or when a Quadlet unit does not generate, start or become healthy. Not for writing Containerfiles or building images, Kubernetes, or Docker-only setups.
# allow: server-paths its units and examples name folders on the target server
# profiles: platform ops
---

# Podman Quadlet

Part of the infra skills. Where the `infra-ops` hub is installed, start there; without it, this skill
stands alone. This skill designs and checks units. It never deploys, restarts, prunes or deletes unless the person asked
for execution, not a plan or a review.

## Rules agents get wrong

| Wrong                                                                      | Right                                                                                  |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `podman generate systemd`, or `systemctl enable` on a generated service    | A Quadlet unit with an `[Install]` section, then `daemon-reload`                       |
| A tag, or a digest plus `AutoUpdate=`                                      | Production: a digest and no `AutoUpdate=`; a pull request bumps the digest             |
| `PublishPort=8080:8080` (all interfaces)                                   | `PublishPort=127.0.0.1:8080:8080` behind the proxy, or a named tailnet address         |
| A health check that systemd ignores                                        | `HealthCmd=` that tests the service, plus `Notify=healthy`                             |
| A password in `Environment=` or in the unit                                | `Secret=<name>,type=mount` and the app reads the file                                  |
| `podman system prune --volumes`, `volume rm`, `volume prune` to "clean up" | Never run them on your own; ask the person in words and wait for a yes before each one |
| `User=` in `[Service]` to make a system unit rootless                      | Put the unit in the service user's search path                                         |

## Sources, in order

1. The person's instructions and the repository's own conventions.
2. Podman's source and tests for the installed version (`github.com/podman-container-tools/podman`,
   `pkg/systemd/quadlet/`), then the installed man pages: `man podman-systemd.unit`,
   `man podman-container.unit`.
3. OS docs for host integration; blogs and other skills last.

If sources disagree, do not average them; decide from the source for the installed version.

**Written for Podman 6.1.4 on AlmaLinux 10.3.** The source skill was validated on Podman 6.1.1;
the generator dry-run has not yet run on 6.1.4 with these examples. Read the server's version with
`podman version --format json` before relying on version-specific rules. If Podman is missing where
you are, stop running Podman commands there, carry on with the project files, and list the checks
still owed on the server. Podman 6 reads vendor defaults from `/usr/share/containers`; files under
`/etc/containers` still win.

## Rootless or rootful

| Choose   | When                                                                                   | Units live in                                                             |
| -------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Rootless | The default for every service                                                          | `/etc/containers/systemd/users/<UID>/` written by Ansible (admin-managed) |
| Rootful  | Only for a need rootless cannot meet safely; write the reason in the unit as a comment | `/etc/containers/systemd/`                                                |

- Run each app as its own non-login service user, with linger on (`loginctl enable-linger <user>`)
  so its services start at boot.
- Admin-managed units give change control, not containment: the service user can still shadow a
  unit from `$XDG_CONFIG_HOME/containers/systemd/`. See
  [references/admin-managed-units.md](references/admin-managed-units.md).
- Never switch to rootful just to bind ports 80 or 443; the proxy owns those.

## Steps

1. **Discover.** Read the existing units, `.network` and `.volume` files, the proxy config, and how
   Ansible ships units. Keep the repository's conventions over this skill's defaults.
2. **Write the units.** One `.container` per service; `.network` and `.volume` units for what the
   service owns, referenced by file name so Quadlet orders them:

   ```ini
   # api.container (version 2.3.0)
   [Unit]
   Requires=db.service
   After=db.service

   [Container]
   Image=ghcr.io/example/api@sha256:<64 hex>
   Network=app.network
   Volume=api-data.volume:/var/lib/api:Z
   PublishPort=127.0.0.1:8080:8080
   Secret=api-db-password,type=mount,target=/run/secrets/db-password
   Environment=DB_PASSWORD_FILE=/run/secrets/db-password
   NoNewPrivileges=true
   DropCapability=all
   HealthCmd=curl -fsS http://127.0.0.1:8080/healthz
   HealthStartPeriod=30s
   HealthOnFailure=kill
   Notify=healthy

   [Service]
   Restart=on-failure
   TimeoutStartSec=300

   [Install]
   WantedBy=default.target
   ```

   `app.network` and `api-data.volume` can be a bare `[Network]` or `[Volume]` line. Set
   `Internal=true` only on a network whose containers publish no ports, such as one holding only
   the database.

   This is vocabulary, not a template: every key must fit the workload. Do not invent a health
   binary or force `ReadOnly=true` on software nobody tested that way.

3. **Pin and update.** Read the digest with `skopeo inspect --format '{{.Digest}}' docker://<image>:<tag>`
   and keep the version in a comment. No `AutoUpdate=` in production; keep
   `podman-auto-update.timer` off for these units. A digest without a bump process goes stale, so
   the repository's dependency bot or CI opens the digest bump.
4. **Health.** The check must prove the service works (an HTTP readiness path, `pg_isready`), not
   that the process lives. `Notify=healthy` makes systemd wait for it; dependents then start on a
   ready service, and a failed rollout shows as a failed start.
5. **Secrets.** Create each Podman secret as the service user, inside a `bws run` child, so the
   value comes from Bitwarden Secrets Manager and never reaches a file, a log or the reply:
   `bws run -- sh -c 'printf %s "$API_DB_PASSWORD" | podman secret create api-db-password -'`.
   The unit names only the secret (`bws-secrets` covers this in depth where installed). Podman's
   file driver protects access but is not encryption at rest. See
   [references/secrets-as-mounts.md](references/secrets-as-mounts.md).
6. **Validate before live.** Run the generator dry-run on the staged folder and fix every error,
   then the checker (last section). See [references/validate-before-live.md](references/validate-before-live.md):

   ```sh
   QUADLET_UNIT_DIRS=<staged-folder> \
     /usr/lib/systemd/system-generators/podman-system-generator --user --dryrun
   ```

   Drop `--user` for rootful units. On the server, `systemd-analyze --user --generators=true verify <name>.service`.

7. **Apply, only when asked.** Ansible writes the files: run it with `--check --diff` first and
   read the diff before the real run (`ansible-change` has the details where installed). Then
   `systemctl --user -M <user>@ daemon-reload` and `systemctl --user -M <user>@ start <name>.service`.
   Record the digest from `podman inspect`, the unit state and the health status as evidence. Keep
   the previous digest for rollback; `podman image prune -a` deletes it.

## Gotchas

- `foo.container` makes `foo.service`, but the container is named `systemd-foo`. Set
  `ContainerName=` or `NetworkAlias=` when other containers reach it by name.
- Do not add `network-online.target` to rootless units; Quadlet already waits on
  `podman-user-wait-network-online.service`.
- Podman 6 bridge networks are isolated from each other by default. Attach a container to the
  networks it needs; never turn isolation off to make traffic flow.
- Rootless port forwarding (`rootlessport`) hides the client's source IP. Put real client IPs in
  the proxy's logs, not the app's.
- Prefer native Quadlet keys over `PodmanArgs=`; the generator cannot reason about raw arguments.
- `After=` orders startup only; add `BindsTo=` or `PartOf=` only when restarts must follow.
- Never mount `podman.sock` into a container or expose it over TCP: it runs code as the service user.
- Copying a live Postgres data folder is not a backup. Dump it (`restic-backup`) and prove a restore
  (`restore-drill`).

## Destructive commands

`podman system prune`, `system reset`, `volume rm`, `volume prune`, `rm -f`, `rmi`, `secret rm`,
`network rm`, `quadlet rm` and `auto-update` without `--dry-run` destroy state or images. Do not run
them as cleanup. When a person asks for one, list exactly what it removes first (`podman volume ls`,
`podman image ls --digests`), then ask the person in words and wait for a yes. Once the
infrastructure guard is installed it asks as well; until then, this question is the only gate.

## References

One rule each, with why, a wrong and a right example:

- [admin-managed-units.md](references/admin-managed-units.md): search paths, ownership, linger
- [install-not-enable.md](references/install-not-enable.md): `[Install]`, never `systemctl enable`
- [digest-no-auto-update.md](references/digest-no-auto-update.md): pinning, auto-update, rollback
- [health-gated-readiness.md](references/health-gated-readiness.md): `HealthCmd=` and `Notify=healthy`
- [names-and-dependencies.md](references/names-and-dependencies.md): container names, references
- [validate-before-live.md](references/validate-before-live.md): the dry-run and the report
- [least-privilege.md](references/least-privilege.md): capabilities, SELinux, the API socket
- [secrets-as-mounts.md](references/secrets-as-mounts.md): Podman secrets from `bws run`
- [storage-and-backups.md](references/storage-and-backups.md): volumes, dumps, drills

## Check

Run the checker on every unit you wrote or changed, from the project folder:

```sh
node <this-skill-folder>/scripts/check-quadlet.mjs <unit-file-or-folder>... --json
```

It reads each unit with its drop-in folders (`container.d/`, `<prefix>-.container.d/`,
`<name>.container.d/`), `.pod` files, and units written in Markdown under a `# <name>.container`
first line. It exits 1 and names the rule for an image not pinned by digest, auto-update set, a port published anywhere but `127.0.0.1` or
the tailnet (`100.64.0.0/10`), a `Network=` other than `none`, a `.network` unit or a named network, a
`PodmanArgs=` option outside its short list, a container without a health check or without
`Notify=healthy`, a missing `[Install]`, a secret in `Environment=` or in a URL, `User=` in
`[Service]`, or a unit made by `podman generate systemd`. The checker catches the mistakes an honest author makes in a unit: a tag, an open port, a
missing health gate, a secret in plain sight. It does not stop an author who disguises a setting on
purpose; a person's review and the infrastructure guard are that boundary. Fix every finding, run the generator dry-run where Podman exists, and
report which server checks did not run. The work is done when both pass.
