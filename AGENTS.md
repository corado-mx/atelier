# atelier

Public MIT repository (`corado-mx/atelier`) for the shared agent kit used across corado-mx projects. It ships skills, subagents, hooks, MCP configs, shared tool configs, and a CLI for Claude Code and Google Antigravity, installed per project.

## Layout

| Path                                | Purpose                                                                                       |
| ----------------------------------- | --------------------------------------------------------------------------------------------- |
| `.claude-plugin/plugin.json`        | Plugin manifest (the repository root is the plugin root)                                      |
| `skills/<name>/SKILL.md`            | One folder per skill (`references/` and `scripts/` opt.)                                      |
| `agents/<name>.md`                  | Subagent definitions                                                                          |
| `evals/<skill>.<case>/`             | Eval cases (`prompt.md` and `graders/<check>.md`)                                             |
| `docs/design/<feature>/DESIGN.html` | Self-contained design pages (generated, do not hand-edit)                                     |
| `docs/evidence.md`                  | Per-skill eval evidence ledger                                                                |
| `NOTICE.md`                         | Credits for every copied or adapted third-party file                                          |
| `packages/<name>/`                  | Shared configs published as `@corado-mx/<name>` ([packages/README.md](packages/README.md))    |
| `packages/guard/`                   | Guard hooks source (TypeScript), corpus and registrations; private, not published             |
| `.atelier/guard.mjs`                | The bundled guard (generated, do not hand-edit)                                               |
| `packages/atelier/`                 | The `atelier` CLI (`install`), published as `@corado-mx/atelier`; not published yet           |
| `apps/`                             | Runnable applications (`apps/clinic/` is its own Cargo workspace and Vite Plus frontend)      |
| `crates/`                           | Shared Rust libraries and CLIs (one-way dependencies; never depend on `apps/` or `platform/`) |

## Commands

| Command                             | What it runs                                                                                   |
| ----------------------------------- | ---------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`    | Install dependencies with strict checks                                                        |
| `pnpm format`                       | Format files with Prettier                                                                     |
| `pnpm format:check`                 | Check formatting without writing                                                               |
| `pnpm audit --audit-level=info`     | Fail on any security advisory                                                                  |
| `pnpm dedupe --check`               | Fail if the lockfile has duplicate resolutions                                                 |
| `pnpm check:skills`                 | Check every `skills/*/SKILL.md` against the skill rules                                        |
| `pnpm test:scripts`                 | Run the kit script tests                                                                       |
| `pnpm lint`                         | ESLint with the shared config, zero warnings                                                   |
| `pnpm typecheck`                    | Type-check the packages' JavaScript under the strict base                                      |
| `pnpm knip`, `pnpm knip:production` | Find unused files, exports and dependencies                                                    |
| `pnpm depcruise`                    | Check import rules (no cycles, `src` never imports `test`)                                     |
| `pnpm check:workflows`              | Check `.github/` with the workflow checker the CI template ships                               |
| `pnpm test`                         | Package tests: per-rule fixtures, then the scratch-repository install (needs the npm registry) |

The guard package has its own commands, each run as `pnpm --filter @corado-mx/guard <script>`: `build` (writes `.atelier/guard.mjs` and `packages/guard/registrations/`), `build:check`, `typecheck`, `test:unit` and `test:functional`. Rebuild after every change under `packages/guard/src`; CI fails when the committed bundle differs from a fresh build. `packages/guard/README.md` lists what the guard catches and what it does not.

The CLI package runs `pnpm --filter @corado-mx/atelier <script>`: `build` (bundles `dist/atelier.mjs` and copies the kit into `kit/`; `pnpm pack` runs it), `typecheck`, `test:unit`, `test:integration` and `test:functional`. A skill names its install profiles in its frontmatter with `# profiles: <names>`; a skill without the line is core.

## Pull requests

- Start branch names with the Linear ticket ID (for example `cor-110-repo-setup`).
- Match the PR title to `^[A-Z]+-\d+ (feat|fix|docs|refactor|test|build|ci|chore|perf|revert)(\(.+\))?!?: .+`. Renovate and Changesets PRs are exempt.
- Squash merge only. Every PR must pass the aggregate `check` status with zero warnings.
- Fill out `.github/pull_request_template.md`. Record copied or adapted MIT/Apache-2.0 files in `NOTICE.md`.

Shared coding, review, testing, and workflow rules live in the atelier kit.

## Toolchain updates

To move pnpm to a new version, change `packageManager` in `package.json` and, in `.github/actions/setup/action.yml`, `PNPM_VERSION` (the release tag, such as `v12.26.0`) and `PNPM_SHA256` (the sha256 digest of the release asset `pnpm-linux-x64.tar.gz`). CI fails when the two versions differ. Renovate raises the release binaries pinned in `.github/` (pnpm, actionlint, zizmor, gitleaks), version and SHA-256 together, through the `# renovate:` comment above each pin, and never auto-merges them. No such Renovate pull request has landed yet, so read the first one's diff before trusting the rule.

`tools/eval-cli` pins the Claude Code CLI for the eval workflow with its own lockfile. It takes pnpm and Node from the same setup action, so it holds no copy of either pin. Keep its `pnpm-workspace.yaml` settings the same as the root's. Do not name any folder `evals` outside the eval cases: `claude plugin eval` treats it as an eval directory and refuses the symlinks in its `node_modules`.

`tools/quint` pins the Quint model checker (`@informalsystems/quint`) with its own lockfile, for the clinic's models in `apps/clinic/spec/models`. Its `pnpm-workspace.yaml` keeps the root's supply-chain settings with two recorded exceptions (`@octokit/endpoint@9.0.6` from the trust policy, and no build script for `protobufjs`), and `tools/quint/fetch-evaluator.sh` installs the Rust evaluator by checksum. Run it with `pnpm --dir tools/quint exec quint`, never `npx`.

`packages/ci-template/src/template/` is the starter other repositories copy. Its `.github/` files, its `ci.yml` (triggers, job headers and steps) and its pnpm settings must stay equal to atelier's own, apart from the atelier-only jobs and steps listed in its sync test; `packages/ci-template/src/check-workflows.mjs` must equal the `github-actions` skill's script. `pnpm test` fails when they drift. Change both together.

Required checks on `main`: `check` (the aggregate gate in `ci.yml`) and `PR title`.
