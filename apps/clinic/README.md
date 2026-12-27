# Consultorio

A small clinic system for a local doctor: front desk, patients, privacy and the agenda. It exists to
**showcase Atelier**, one framework for building products: requirements as domain objects, red-first checks
at every stage, fakes kept honest by contract suites, formal models, event-driven validation and telemetry,
all driven by agents through domain objects.

Local only. Nothing here is deployed to a real server. All data is synthetic.

## Layout (inside `apps/clinic` after the import)

| Path                              | Owner                                                                       | What                                                                  |
| --------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `spec/requirements/`              | product                                                                     | Requirements as data, one file each (`CLN-<feature>.<n>.yaml`)        |
| `spec/features/`                  | product                                                                     | Features `CLN-1` (patients), `CLN-2` (agenda), `CLN-3` (staff access) |
| `spec/handovers/`                 | `atelier req advance`                                                       | Append-only handovers per requirement; the stage is derived from them |
| `spec/models/`                    | COR-138, COR-140, COR-146                                                   | Quint models (design-stage formal checks)                             |
| `spec/fixtures/people.json`       | product                                                                     | The fixed fictitious corpus every fixture and scenario uses           |
| `src/`, `database/`, `resources/` | COR-134, then each feature ticket                                           | The Laravel Rust app (Inertia, React, TypeScript)                     |
| `crates/agenda-core/`             | COR-138                                                                     | Pure scheduling rules with property tests and Kani proofs             |
| `scenarios/`                      | COR-149 (config, support, sample), then each feature ticket (its own specs) | Playwright scenarios, one per requirement example; k6 load checks     |
| `design/`                         | COR-142                                                                     | Penpot board exports and design tokens                                |
| `ops/dev/`                        | COR-134                                                                     | Dev container and runner                                              |
| `evidence/`                       | everyone                                                                    | Scrubbed JSON summaries of red and green moments, per requirement     |
| `docs/`                           | product                                                                     | Plan and contracts between workstreams                                |

## Rules

Read `AGENTS.md` first. The plan is `docs/plan.md`; the contracts are in `docs/contracts/`.
