# tools/quint

Standalone pnpm package that pins `@informalsystems/quint` (`0.35.1`) with its own lockfile, matching the `tools/eval-cli` pattern in the root `AGENTS.md`.

## Supply-chain policy and exceptions

`tools/quint/pnpm-workspace.yaml` mirrors the root repository's supply-chain settings (`strictPeerDependencies: true`, `engineStrict: true`, `minimumReleaseAge: 4320`, `strictDepBuilds: true`, `trustPolicy: no-downgrade`), with two narrow, documented exceptions:

1. **`trustPolicyExclude: ['@octokit/endpoint@9.0.6']`** — `@informalsystems/quint@0.35.1` transitively depends on `@octokit/request@8.4.1` -> `@octokit/endpoint@9.0.6`, which triggers pnpm's `no-downgrade` trust check. The exception is pinned to that exact version so `no-downgrade` stays enforced for every other dependency.
2. **`allowBuilds: { protobufjs: false }`** — explicitly denies `protobufjs`'s postinstall script so `strictDepBuilds: true` passes without executing lifecycle scripts.

## Rust evaluator pre-fetch (checksum-pinned)

By default, `quint run --backend=rust` downloads `quint_evaluator` (`v0.8.0`) from GitHub on first use without a local checksum check. `tools/quint/fetch-evaluator.sh` pre-fetches `quint_evaluator-x86_64-unknown-linux-gnu.tar.gz` (`v0.8.0`), verifies both the archive and unpacked binary SHA-256 digests, and places the executable at `${HOME}/.quint/rust-evaluator-v0.8.0/quint_evaluator` where Quint finds it without contacting GitHub.

## Install and run

```bash
pnpm --dir tools/quint install --frozen-lockfile
bash tools/quint/fetch-evaluator.sh
pnpm --dir tools/quint exec quint --version
```
