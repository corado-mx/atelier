# Consultorio: agent rules

This app showcases Atelier, one framework for building products. How you work matters as much as what you
build: every step must leave evidence that a person can replay in a walkthrough. After the import it lives
at `apps/clinic` in the atelier repo; paths below are relative to it.

## Hard rules

- **Nothing is deployed to a real server.** The only outside services are the demo-scoped ones the owner
  approved (the Consultorio Linear project, one local Penpot file, one Sentry project); everything else (SMS,
  WhatsApp, e-mail, payments) sits behind ports with fakes.
- **Never push, never run `gh`, never touch Linear.** Commit only on your own branch, small signed commits,
  messages like `COR-138 feat(clinic): book an open slot`. Never rewrite history or merge other branches;
  the lead pushes, opens pull requests and updates Linear. Code that wraps `gh` or Linear (atelier's
  `CodeHost` and `Tracker` adapters) is tested with fakes and recorded fixtures; the real calls run only in
  CI or by the lead.
- **Synthetic data only.** Use the fixed fictitious corpus in `spec/fixtures/people.json`, e-mail addresses
  ending in `.test`, and phone numbers from `+52 55 0000 0000` to `+52 55 0000 9999`. No generated names, no
  real names, phones or medical data. A CI check rejects anything else.
- **No secrets in git.** Local config uses git-ignored `.env` files; commit `.env.example` only. Secrets come
  from Bitwarden through the lead.
- **Stay in your folders.** Each ticket lists the folders it owns. To change a contract in `docs/contracts/`
  or a requirement in `spec/`, write the proposal in your final report instead of editing it.
- **No host installs.** Rust runs in the dev container (`ops/dev/run.sh`), as your own user, with images
  pinned by digest. Pin every tool exactly.
- **No MCP servers and no RPC layer in v1.** Tools are reached through our own typed clients over a CLI or
  API; the app is reached through its routes and its console commands (`--json`).

## How we build

- **Red first, at every stage.** Write the failing check before the code that makes it pass: scenario, model
  invariant, contract test, unit test, proof. Red must fail on an assertion; a compile error, crash or zero
  tests run is invalid. Commit the red checks first and the code after, so CI records the red run.
- **Per-example targets.** Each requirement example runs on the targets its requirement lists, narrowed by
  the example's own `targets`. Only `fake` and `stack` may use `clinic scenario:load` (it is compiled out of
  the release image); `candidate` examples use public routes and the release operations commands.
- **Domain objects everywhere.** In the app, ports are Rust traits, adapters implement them, and a factory
  picks the adapter from config. The `atelier` and `atelier-platform` CLIs (TypeScript) are command objects
  over domain objects; `--json` is only how they print.
- **Fakes stay honest.** Every fake implements the same port as the real adapter and passes the same contract
  suite.
- **Event-driven checks only.** Checks run on change, push, deploy, release and flag change. Never schedule a
  nightly or periodic validation run.
- **Strict gates, zero warnings.** clippy pedantic with `-D warnings` everywhere; pure crates (such as
  `crates/agenda-core`) and domain modules also deny `unwrap_used`, `expect_used`, `panic` and
  `indexing_slicing`, with any allowance for framework-generated code written next to it.
  `#![forbid(unsafe_code)]`, TypeScript strict, ESLint zero warnings.

## Evidence

Gates read only structured reports from CI runs (see `docs/contracts/evidence.md`). For the walkthrough, run
a red or green moment locally through `scripts/evidence.sh`, for example:

```sh
scripts/evidence.sh build CLN-1.1 red -- ops/dev/run.sh 'cargo nextest run register_patient'
```

It writes a structured-fields-only JSON summary to `evidence/<id>/NN-<stage>-<red|green>.json` (counts,
failing test names and failure kinds, commit, target; no free text, command lines, or assertion messages).
Raw logs are never committed.

## Final report

End with: branch and head SHA, what is green, what is still red and why, contract changes you need, the
commands to reproduce, and the evidence files to show.

## Laravel for Rust layout

This is a full-stack Laravel for Rust application (`clinic` package, `[lib] name = "app"`) with an Inertia +
React + TypeScript + Tailwind frontend:

- `src/app.rs` — Application configuration (`Application::configure()`), migrations, auth, routing, and middleware.
- `src/routes/` — Route definitions (`web.rs`, `api.rs`, `channels.rs`).
- `src/http/handlers/` — Request handlers organized by resource.
- `src/http/middleware/` — Application middleware (including `HandleInertiaRequests`).
- `src/models/` — Database models and factories.
- `src/config/` — Application configuration structs.
- `src/console/` — Console commands.
- `src/events/` & `src/listeners/` — Application events and listeners.
- `database/migrations/` — Forward-only database migrations.
- `resources/js/pages/` — Inertia React page components.
- `tests/` — Feature and direct component tests (`#[laravel::test]`).

## Commands (run in Docker via `ops/dev/run.sh`)

All commands below assume `apps/clinic` as the working directory (paths relative to `apps/clinic`):

- Format Rust: `WS=<ws> ops/dev/run.sh 'cargo fmt --check'`
- Lint Rust: `WS=<ws> ops/dev/run.sh 'cargo clippy --all-targets -- -D warnings'`
- Audit Rust deps: `WS=<ws> ops/dev/run.sh 'cargo deny check'`
- Test Rust against Postgres: `WS=<ws> ops/dev/run.sh 'cargo nextest run --locked'`
- Test evidence scrubber: `python3 -B -I -m unittest discover -s scripts -p 'test_*.py'`
- Run app commands: `WS=<ws> ops/dev/run.sh 'cargo run -- <command>'` (e.g. `route:list`, `list`, `migrate`)
- Audit frontend deps: `WS=<ws> ops/dev/run.sh 'npm audit && npm audit signatures'`
- Typecheck frontend: `WS=<ws> ops/dev/run.sh 'npm run types:check'`
- Lint/format frontend: `WS=<ws> ops/dev/run.sh 'npm run check'` / `npm run check:fix`
- Build frontend assets: `WS=<ws> ops/dev/run.sh 'npm run build'`

## Laravel for Rust conventions

- Check the installed framework docs first. Never guess Laravel for Rust APIs from Laravel PHP or other Rust
  frameworks — use the `writing-laravel-rust-apps` skill to locate and read the exact Markdown docs for the
  pinned `laravel-rust` version (`=0.6.0`).
- Check sibling files before adding new code and match the application's existing patterns. Keep a model's
  factory and policy in the same file as the model, and group small sets of events or listeners together.
- Keep handlers lean and resource-oriented, using standard CRUD actions (`index`, `show`, `create`, `store`,
  `edit`, `update`, `destroy`). For operations outside those verbs, add a focused sub-resource handler module.
- Write expressive, direct, idiomatic Rust. Use ports (Rust traits) and adapters with honest fakes at external
  and domain boundaries rather than leaking concrete clients into handlers. Use comments sparingly — only for
  a non-obvious *why*.
- Keep tests focused on app behavior. Write HTTP feature tests (`app.get`, `app.post`, etc.) using framework
  fakes (`queue::fake`, `mail::fake`, etc.) and port fakes, and test jobs, listeners, and scheduled logic
  directly in their own test files. Do not test framework behavior itself.

## Framework skills

Load the relevant skill under `.agents/skills/` when working on these areas:

- `writing-laravel-rust-apps` — Locating version-matched framework docs, application structure, resource handlers, action functions, and Rust style.
- `database-and-models` — Models, typed queries, relationships, forward-only migrations, schema builder, and factories.
- `validation-and-input` — Typed request bodies (`Valid<T>`), query structs (`Query<T>`), authorization hooks, and custom rules.
- `auth-and-authorization` — Session/request authentication, two-factor authentication, personal access tokens, password confirmation, auth pages, `#[policy]` structs, and permission checks.
- `queues-and-workflows` — Queued jobs, durable workflows, events, listeners, and scheduled tasks.
- `ai-sdk` — AI agents, tools, structured output, streaming chat, conversations, embeddings, media generation, classification, and AI fakes.
- `testing-laravel-rust-apps` — Writing feature tests, database/factory/seeder setup, faking subsystems, and testing jobs and scheduled code directly.
- `inertia-frontend` — Building Inertia v3 + React + TypeScript pages, forms, shared props, and Vite Plus assets.
- `upgrading-laravel-rust` — Upgrading `laravel-rust` and applying applicable changes from `docs/upgrade.md`.
