# Consultorio build plan

Consultorio is a clinic system for a local doctor. It lives at `apps/clinic` in the atelier monorepo and
exists to show **Atelier**, one name with two parts: **Atelier** (build, the `atelier` CLI in
`packages/atelier`) decides whether a feature is ready to release; **Atelier Platform** (run,
`atelier-platform` / `ap` in `platform/cli`) decides whether a release is operating safely. Only an image
digest plus a release manifest goes down; only facts come back up as events. The contracts are in
`docs/contracts/` (`atelier.md`, `evidence.md`, `ui.md`); the requirements are in `spec/`.

## Stack (pinned)

| Layer           | Choice                                                                                                                                                                                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| App             | Laravel Rust `=0.6.0`, its own Cargo workspace in `apps/clinic`, Rust 1.100 (MSRV 1.99), edition 2024                                                                                                                                                  |
| UI              | Inertia v3, React 19, TypeScript, Tailwind v4 (theme from the Penpot tokens), Vite Plus                                                                                                                                                                |
| Data            | PostgreSQL 17 everywhere, tests included                                                                                                                                                                                                               |
| Boundaries (v1) | No RPC layer. Browser via Inertia with ts-rs prop types (drift check in CI). Tools via the app binary's console commands with `--json`. Scenarios load data through public routes and `clinic scenario:load`, which exists only in non-release builds. |
| Background work | Queues and the scheduler; reminders through a transactional outbox and an idempotent dispatcher                                                                                                                                                        |
| Flags           | Laravel Rust feature flags; flips go through `ap flag set`, are audited, and emit `flag.changed`                                                                                                                                                       |
| Telemetry       | Built-in OpenTelemetry to a local Grafana stack; errors to a demo Sentry project with personal data scrubbed                                                                                                                                           |
| Checks          | clippy pedantic everywhere, restriction lints on pure crates and domain modules; nextest, proptest; Kani and Quint (installed by COR-138); Storybook component tests with accessibility; Playwright scenarios; k6 (COR-137); Trivy (COR-150)           |

## Tickets (Linear project Consultorio)

| Ticket  | Work                                                                                                     | Requirements     | Blocked by                       |
| ------- | -------------------------------------------------------------------------------------------------------- | ---------------- | -------------------------------- |
| COR-134 | Clinic app in the atelier repo, CI lane                                                                  | foundation       |                                  |
| COR-135 | Atelier domain and CLI                                                                                   | framework        |                                  |
| COR-141 | Atelier Platform v0                                                                                      | framework        |                                  |
| COR-142 | Penpot design and tokens (self-hosted Penpot)                                                            | design stage     |                                  |
| COR-143 | Telemetry: Sentry and local Grafana                                                                      | telemetry fields |                                  |
| COR-148 | Sign staff in with their role                                                                            | CLN-3.1          | COR-134, 149                     |
| COR-149 | Scenario harness and Storybook; the framework contract suite every Laravel Rust upgrade must pass        | all              | COR-134                          |
| COR-150 | Build and scan the release image; the `/ready` route                                                     | release gate     | COR-134, 135, 141                |
| COR-136 | Walking skeleton: register a patient with consent                                                        | CLN-1.1          | COR-134, 135, 141, 148, 149, 150 |
| COR-137 | Find patients by name or phone, fast                                                                     | CLN-1.2          | COR-136                          |
| COR-145 | Keep clinical notes private                                                                              | CLN-1.3          | COR-136                          |
| COR-146 | Audit every patient-record access                                                                        | CLN-1.4          | COR-136, 145                     |
| COR-147 | Withdraw consent                                                                                         | CLN-1.5          | COR-136                          |
| COR-138 | Book without double booking (design stage started early: `agenda-core` and the Quint models need no app) | CLN-2.1          | COR-136                          |
| COR-139 | Reschedule and cancel                                                                                    | CLN-2.2          | COR-138                          |
| COR-140 | Reminders exactly once, behind a flag                                                                    | CLN-2.3          | COR-138, 139, 141, 147           |
| COR-144 | The example-led deck (phase 1 started early; real screenshots replace pending frames as tickets land)    | presentation     | COR-136, 142, 143                |

Each builder works on a branch named after its ticket, owns only the folders its ticket lists, commits
locally and never pushes or runs `gh`. The lead merges one branch at a time, owns shared files (lockfiles,
`routes/web.rs`, generated types) when two tickets touch them, opens pull requests, and updates Linear.
Every pull request is reviewed by the council (Fable, Codex, Neon) minus the model that wrote it.

## Order (red first)

1. **Spec:** `atelier req lint` passes; `atelier req sync` creates the feature issues; the owner approves the
   examples in Linear. Scenarios are written first and are valid-red on `fake`.
2. **Design:** Penpot boards and tokens; one story per state, red until built; Quint models fail without
   their guarantee and pass with it.
3. **Contract:** routes, inputs, prop types and console command schemas exist before the logic.
4. **Build:** domain code, migrations and UI until `fake` is green. **Validation checkpoint:** the owner uses
   the app on his Mac against `fake`.
5. **Integrate:** green on `stack`; contract suites green against fakes and real adapters; load checks pass.
6. **Release:** the image is built and scanned; the manifest is written; the owner gives the go in Linear;
   `ap deploy --env candidate`; the deploy event runs every example that targets the candidate.
7. **Operate:** `ap flag set` turns features on and reruns the scenarios; Sentry and Grafana show the app; a
   synthetic alert becomes a Linear issue.

Nothing is deployed to a real server. The candidate is the release image on this machine.
