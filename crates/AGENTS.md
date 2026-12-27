# Shared crates (`crates/`)

Shared Rust libraries and CLIs (for example, `atelier-domain` and `atelier`). `apps/clinic` stays its own Cargo workspace for now so changes under `crates/` do not recompile `laravel-rust`.

## Dependency rules

- **One-way dependencies only.** Crates under `crates/` must never depend on `apps/` or `platform/`.
- **Strict lints.** Forbid `unsafe_code` (`unsafe_code = "forbid"`), deny clippy `pedantic`, `unwrap_used`, `expect_used`, `indexing_slicing`, and `panic` (for non-test code), and run clippy with `-D warnings`.
- **Pinned toolchain.** Pin the Rust toolchain in `rust-toolchain.toml` (matching `apps/clinic/ops/dev/Dockerfile`, Rust `1.100.1`).

## Data and safety

- **Synthetic data only.** Use synthetic fixtures in tests; never commit real user data or secrets.

## Running checks in Docker

Do not install Rust on the host. Use `consultorio-dev:0.1`, the shared cargo registry volume `consultorio-cargo`, and a per-worktree target volume (`atelier-target-<ticket>`):

```sh
docker run --rm --user "$(id -u):$(id -g)" \
  -v "$PWD":/work -w /work \
  --mount type=tmpfs,destination=/cache/home,tmpfs-mode=1777 \
  --mount type=tmpfs,destination=/cache/cargo,tmpfs-mode=1777 \
  -v consultorio-cargo:/cache/cargo/registry \
  -v atelier-target-<ticket>:/cache/target \
  -e HOME=/cache/home \
  -e CARGO_HOME=/cache/cargo \
  -e CARGO_TARGET_DIR=/cache/target \
  consultorio-dev:0.1 \
  bash -c 'cargo fmt --all -- --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace'
```
