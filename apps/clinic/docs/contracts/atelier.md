# Atelier contract (build CLI, platform CLI, events)

Atelier is one name with two parts. **Atelier** (build) decides whether a feature is ready to release.
**Atelier Platform** (run) decides whether a release is operating safely. Production needs both.

| Part                                | Lives in                                                             | Language   | Command                        |
| ----------------------------------- | -------------------------------------------------------------------- | ---------- | ------------------------------ |
| Atelier (build)                     | `packages/atelier` (the existing CLI, which already ships `install`) | TypeScript | `atelier`                      |
| Atelier runtime libraries apps link | `crates/` (empty until an app needs one)                             | Rust       | none                           |
| Atelier Platform (run)              | `platform/cli`                                                       | TypeScript | `atelier-platform`, alias `ap` |
| Telemetry stack                     | `platform/telemetry`                                                 | config     | none                           |

Rules for both CLIs: commands are objects that take and return domain objects; `--json` is only how they
print. Exit codes: 0 ok, 1 error, 2 usage, 3 blocked by a gate. Every outside tool is reached through a typed
client over its CLI or HTTP API, behind a port with a fake; the fake and the real adapter pass one shared
contract suite. No MCP. Real adapters carry an allowlist of the projects or repositories they may touch and
refuse anything else (with a test). Their live contract runs are opt-in and run by the lead, never in pull
request or fork jobs: they run only in the manually dispatched `live-contracts` workflow, in a protected
`live` environment that needs the owner's approval.

## Where code lives (promotion)

Code starts in the app. It moves to an Atelier library (`crates/` for Rust, `packages/` for TypeScript)
when a second app needs it. It becomes an Atelier Platform service only for one of these reasons: shared
truth that several apps must agree on, a privileged credential apps must not hold, a central quota or rate
limit, a consumer in another language, or isolation (security or failure). Typed RPC (Connect) arrives with
the first service, payments, app-to-app reads, mobile, or a non-Rust consumer; v1 has none.

## Domain objects

- `Requirement`: from `apps/clinic/spec/requirements/*.yaml`, validated by `schema.json`. Its `status` field is
  informational only. Paths in `verify` are relative to the app root (`apps/clinic`); `req lint` checks their
  form, and the gate of the stage that needs a check verifies that it exists.
- `Feature`: from `apps/clinic/spec/features/*.yaml`, a group of requirements. Gates apply **per requirement**,
  so one requirement can reach release while its siblings are still in spec. A feature's stage is the
  earliest stage of its requirements, shown for reading only.
- `Evidence`: a structured tool report (Playwright JSON reporter, nextest JUnit, Quint and Kani output, k6
  summary) fetched by CI run id, so its commit SHA and target (`fake`, `stack`, `candidate`) come from the
  run, never from the caller. See `evidence.md`.
- `Gate`, `Blocker`, `Handover { requirement, from, to, at, by, commit, red_run, green_run }`. Handovers are
  append-only JSON lines in `apps/clinic/spec/handovers/<requirement>.jsonl`, written by `atelier req advance`
  and committed with the work. A requirement's stage is **derived** from its last handover, never stored.
- `Approval`: read from the Linear issue's history: the `requirements-approved` label (or the release go)
  applied by the configured owner's Linear user id. The API key atelier uses can never count as the owner.
- `ReleaseManifest { app, version, image_digest, requirements[{id, evidence}], secrets[names],
flags[], migrations{forward_only, backward_compatible}, health: "/up", ready: "/ready" }`.

## Gates

A gate fails when zero matching checks ran. "Red" means a named check mapped to the requirement failed on
an assertion; a compile error, a crash or zero tests is **invalid**, not red. "Green" means at least one
matching check ran and passed. Green counts only from a CI run at the commit under review; red counts only
from a CI run at an earlier commit of the same branch (the red-tests commit is pushed first and its run
recorded). Reports are fetched by run id through `CodeHost`.

| From → to           | Must hold                                                                                                                                                      |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| spec → design       | every requirement passes `atelier req lint`; owner approval in Linear history; each requirement has ≥1 scenario, valid-red on `fake`                           |
| design → contract   | listed model invariants checked (red without the fix, green with it); one story per state in the UI contract, red until built                                  |
| contract → build    | routes and inputs for every example exist; ts-rs prop types match the committed files; console command schemas match                                           |
| build → integrate   | scenarios green on `fake`; unit, property, proof, db and arch checks green; clippy, tsc, component tests green                                                 |
| integrate → release | scenarios green on `stack`; contract suites green against fakes and real adapters; load checks within target                                                   |
| release → operate   | release image built and scanned (Trivy: no critical or high); manifest written; every example that targets `candidate` green on it; owner go in Linear history |

## Environments and scenarios

- `fake`: the app with fakes for outside services, on Postgres. `stack`: the full local stack (queue worker,
  telemetry). `candidate`: the release image on this machine, production-like.
- Each example runs on the targets its requirement lists, narrowed by the example's own `targets` when the
  example needs setup only `fake` and `stack` can create (5,000 patients, an injected crash, a failing write).
- On `candidate` deploy and flag events, the build side runs every example that targets `candidate`, through
  public routes and the release operations commands. Each run starts clean: `ap reset --env candidate` drops and recreates the candidate's database at the Postgres level (the platform owns the candidate database; the app has no wipe command), reruns the migration container, re-applies the recorded flags and waits for `/ready`, so scenarios that register or book never repeat on old data. v1 has no production data to keep. The release image is built without the `scenarios`
  Cargo feature, so `clinic scenario:load` does not exist in it.
- Release operations commands exist in every build because a real clinic needs them; they are audited:
  `clinic migrate`, `clinic feature:set <flag> on|off`, `clinic staff:create <email> --role <role>` (the
  first staff accounts) and `clinic reminders:dispatch` (send due reminders now; the scheduler runs it daily
  at 18:00).
- `prod_safe` matters only for a real production environment, which v1 does not have.

## `atelier` (build)

```
atelier req lint [--json]
atelier req sync <feature> [--dry-run]        # create or update the Linear issues; writes the tracker ids
atelier req pull <feature>                    # read approval from the issue history
atelier req advance <requirement> --red-run <id> --green-run <id> [--dry-run]   # check the gate; append a handover
atelier req trace <requirement> [--json]      # requirement → checks → evidence → handovers
atelier evidence ingest --run <ci-run-id> [--json]   # fetch and summarize a run's reports
atelier feature status <feature> [--json]     # per-requirement stages, read only
atelier status <feature> [--post]             # status block on the Linear issue
atelier on-event <events-file>                # react to platform events (deploy, flag, alert)
atelier release manifest --image <digest>
atelier release check [--json]
```

Ports: `Tracker` (Linear, typed client generated from Linear's GraphQL schema), `CodeHost` (GitHub through
`gh … --json`; it also fetches CI run reports by run id. Builders never run it: they test it with fakes and
recorded fixtures, and the real adapter runs only in CI with the workflow's read-only token or by the lead), `EvidenceStore`, `DesignSource` (Penpot HTTP API,
read tokens and frames; the clinic's design scripts are its first client), `App` (the app binary's console
commands with `--json`). An `alert.fired` event becomes a Linear issue through `Tracker`; that is atelier's job.

## `atelier-platform` / `ap` (run)

```
ap deploy --env candidate --manifest <file>   # one migration container, then the app; waits for /ready
ap status [--env candidate] [--json]
ap flag set <name> on|off --env <env>         # through the app's console command; audited; emits flag.changed
ap rollback --env <env>                       # previous image only; refused when a migration is not backward-compatible
ap reset --env candidate                      # fresh database, migrations, recorded flags; refused for any other env
```

Ports: `Runtime` (Docker, Podman, fake), `AppConsole` (container exec, fake), `EventSink` (file, fake).

## Events

JSON lines in `platform/events/<env>.jsonl`, documented in `platform/events/README.md`: `release.built`,
`deploy.succeeded`, `deploy.failed`, `release.promoted`, `release.rolled_back`, `flag.changed`, `alert.fired`.
Each line has id, time, env, kind, image digest, requirement ids when known, and a payload.
