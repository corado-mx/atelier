# @corado-mx/atelier-platform

Runs Atelier releases locally, flips feature flags, resets `candidate`, rolls back deployments, and
emits platform events. Publishes `atelier-platform` and its alias `ap`.

```sh
ap deploy --env candidate --manifest ops/release/manifest.json
ap status [--env candidate] [--json]
ap flag set appointment-reminders on --env candidate
ap rollback --env candidate
ap reset --env candidate
```

## Release manifest

```json
{
  "app": "clinic",
  "version": "0.1.0",
  "image_digest": "clinic@sha256:1111111111111111111111111111111111111111111111111111111111111111",
  "requirements": [{ "id": "CLN-1.1", "evidence": ["ev-1"] }],
  "secrets": ["DATABASE_URL"],
  "flags": ["appointment-reminders"],
  "migrations": {
    "forward_only": true,
    "backward_compatible": true,
    "command": ["clinic", "migrate", "--force"]
  },
  "health": "/up",
  "ready": "/ready"
}
```

- `image_digest` must be an immutable digest (`name@sha256:<64 lowercase hex>`).
- `health` and `ready` are **required, distinct canonical paths** (single leading `/`, no scheme,
  host, or `//`). Deploy and rollback stage the new container under a temporary name, wait for both
  `/up` and `/ready` against the staged container's own origin (rejecting redirects and off-origin
  responses), and swap atomically by renaming the old container aside, renaming the staged one in,
  and removing the old one (restoring the old one on any failure).
- `migrations` is either `false` or `{ "forward_only": true, "backward_compatible": true|false, "command": [...] }`.
  Running migrations without `forward_only: true`, explicit `backward_compatible`, and a non-empty
  `command` is refused.
- `secrets` must list secret names only, never reserved runtime variables (`PATH`, `LD_PRELOAD`,
  `DOCKER_HOST`, `DOCKER_CONTEXT`, `PORT`, `BWS_ACCESS_TOKEN`, `ATELIER_*`). All declared secrets
  are verified via `bws run --no-inherit-env` (using an absolute Node executable path) in preflight
  before any migration executes; there is no host-env fallback.

## Forward-only migrations and rollback

Database migrations are forward-only: `deploy` runs the manifest's migration command and `rollback`
restores the previous release image only (never running down migrations). Schema changes must
follow an **expand-then-contract** pattern so the previous release image remains compatible with
the migrated schema.

If a release's migration is marked `"backward_compatible": false`, a migration barrier is persisted
immediately after the migration container exits `0` — even if staging or readiness then fails.
Every environment mutation (`deploy`, `rollback`, `reset`, `flag set`) is serialized by a per-env
`O_EXCL` lockfile (with stale-lock recovery), and `rollback` re-reads and re-checks the barrier
immediately before promotion, refusing with `migration-not-backward-compatible` (exit `1`) without
touching the running container.

## Candidate environment and `ap reset`

`candidate` is a local, production-like environment running the release image (the release image
has no `scenario:load` or `db:wipe` command). The platform owns the candidate database: `ap`
provisions one digest-pinned, ownership-labelled `postgres:17` container on a private network per
candidate environment and injects `DATABASE_URL` into both migration and app containers.

Before scenario runs, `ap reset --env candidate` drops and recreates that database at the Postgres
level, reruns the active release's migration container (refusing with `no-migration-command` when
the manifest declares no migration command), re-applies every recorded feature flag through
`AppConsole`, waits for `/up` and `/ready`, and emits `deploy.succeeded` with `payload.reset: true`.
`reset` refuses any environment other than `candidate`.

## Local daemon, ownership, and allowlists

- `dockerRuntime` passes `--context default` on every `docker` call (overriding any saved
  non-default context) and refuses non-local `DOCKER_HOST` or non-`default` `DOCKER_CONTEXT`.
- `podmanRuntime` refuses any non-empty `CONTAINER_CONNECTION` or `CONTAINER_HOST`.
- Both runtimes and `containerExecAppConsole` verify Atelier Platform ownership labels before
  replacing, removing, or execing into any container.
- `bwsSecretsProvider` allowlists target environments (default `["candidate"]`).
- `fetchHttpProbe` allowlists target hostnames (default `["127.0.0.1", "localhost", "[::1]"]`),
  disables redirects (`redirect: "manual"`), and checks the original origin.

## Events

Events are appended as JSON lines (`v: 1`) to `platform/events/<env>.jsonl`. See
[`../events/README.md`](../events/README.md) and [`../events/schema.json`](../events/schema.json).

## Output and exit codes

Every command takes `--json`, `--dry-run`, and `--help`. With `--json` it prints one envelope:
`{ ok, command, data, refusals, warnings }`.

Exit codes match the Atelier contract: `0` ok, `1` error or refused, `2` usage, `3` blocked by a
gate (unused in `ap` v1).
