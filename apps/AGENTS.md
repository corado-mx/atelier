# Applications (`apps/`)

Runnable applications in the atelier monorepo. `apps/clinic` keeps its own standalone Cargo workspace (`apps/clinic/Cargo.toml` + `apps/clinic/Cargo.lock`) so changes to unrelated Rust crates do not recompile `laravel-rust`.

## Dependency rules

- **One-way dependencies only.** An app may depend on shared crates in `crates/`, never the reverse.
- **Apps never import each other.** Nothing under `apps/<a/>` may depend on or import from `apps/<b/>`.
- **Separate from the kit.** `apps/` is excluded from the `@corado-mx/atelier` kit bundle and from root Prettier, ESLint, and depcruise (`platform/` stays covered by the root tools; Renovate covers `apps/clinic/` with `automerge: false`).

## Data and safety

- **Synthetic data only.** Never commit real names, phone numbers, medical records, or credentials.
- **No secrets in git.** Keep local config in git-ignored `.env` files; commit `.env.example` only.

## Running `apps/clinic` in Docker

Do not install Rust on the host. `apps/clinic/ops/dev/run.sh` builds the dev image from `apps/clinic/ops/dev/Dockerfile` when missing (Rust 1.100.1, Node 24.21.0, `cargo-nextest`, `cargo-deny`, `gitleaks`, `python3`, `psql`), pins it by image ID, and runs against a digest-pinned `postgres:17-alpine` container on a private Docker network.

`apps/clinic/ops/dev/run.sh` suffixes the Postgres container, database name, Docker network, and Cargo target volume with `$WS` (or the current branch) plus a short hash of the worktree path, runs Postgres as its own user (`70:70`), and runs the dev container as your host UID/GID with user-writable cache volumes. You may also override the target volume explicitly with `TARGET_VOLUME=atelier-target-<ticket>`.

All commands below assume the repository root as the working directory:

```sh
# Rust format, strict clippy, cargo-deny, nextest against Postgres, and scrubber tests
TARGET_VOLUME=atelier-target-<ticket> \
  apps/clinic/ops/dev/run.sh \
  'cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo deny check && cargo nextest run --locked && python3 -B -I -m unittest discover -s scripts -p "test_*.py" -v'

# Frontend install, audit, signature verification, type check, lint/format, and build
TARGET_VOLUME=atelier-target-<ticket> \
  apps/clinic/ops/dev/run.sh \
  'npm ci --no-fund && npm audit && npm audit signatures && npm run types:check && npm run check && npm run build'
```

## Frontend package manager (`apps/clinic`)

`apps/clinic` keeps `npm` with its own `package-lock.json` instead of joining the root `pnpm` workspace:

1. Root `pnpm-workspace.yaml` enforces `trustPolicy: no-downgrade`, which rejects `vite-plus@1.8.0`'s transitive dependency `tsrs@=7.1.0-beta.tsrs4`.
2. `apps/clinic` overrides `vite` to `npm:@voidzero-dev/vite-plus-core@8.3.8001`, which conflicts with `packages/atelier`'s `vite` / `vitest`.
3. Root `package.json` enforces Node `^26.14.0` (`engineStrict: true`), while the clinic dev image ships Node `24.21.0`.
