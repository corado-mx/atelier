---
name: dependencies
description: Adds and upgrades dependencies, runtimes and toolchains to the latest stable version at least 3 days old (LTS for runtimes, never a pre-release), checked against the registry before any version is written; reads Renovate pull requests; and fixes install, audit and lint warnings at their cause instead of silencing them. Use when adding or upgrading a package, Node, pnpm, TypeScript, Python or uv, reviewing a Renovate PR, or when install, audit or CI reports a dependency warning. Not for explaining package.json fields in general.
---

# Dependencies

Every corado-mx repo runs on the latest safe versions with zero dependency errors, issues or
warnings, from its first commit. CI fails on a warning; it never just prints one.

## Pick the version

| What                            | Version to use                                                                                       |
| ------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Node                            | the newest release on the current LTS line, never the Current line, in `.node-version` and `engines` |
| pnpm, TypeScript, every package | the newest stable release                                                                            |
| Anything                        | never a pre-release, beta or release candidate; published at least 3 days ago                        |
| GitHub Actions                  | the full commit SHA of the latest release, with the version in a comment                             |
| Python                          | the newest line in bugfix status (apps), or both bugfix lines (libraries); see `python-guidelines`   |

**Check the registry before writing a version.** Never write one from memory: it is stale or
invented. Run this skill's script for each package, by its full path:

```sh
node <this-skill-folder>/scripts/latest-version.mjs <package> --json
node <this-skill-folder>/scripts/latest-version.mjs node --json
```

It prints the version to use: stable, not deprecated, not above the registry's `latest` tag, and at
least 3 days old. Add `--check <version>` to judge a version that is already written.

Then check that the release fits the project: its `engines` and peer dependencies must accept the
project's Node and the versions already installed. If the newest release needs a newer runtime, use
the newest release that fits, or upgrade the runtime as its own visible change.

Then add it with the repo's package manager (read `packageManager` in `package.json`; never assume
npm), in the repo's range style. atelier and the shared configs pin exact versions
(`pnpm add -E <name>@<version>`). Never edit a lockfile by hand.

The 3-day minimum release age is set twice so a bot and a person agree: `minimumReleaseAge: "3 days"`
in Renovate, and `minimumReleaseAge: 4320` (minutes) in `pnpm-workspace.yaml`. Security fixes may skip
the wait.

## Python projects

A Python project uses uv in place of pnpm. Everything above holds, with these changes:

| pnpm                                               | uv                                                                                                                    |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `latest-version.mjs`, then `pnpm add -E`           | `uv add <name>`: it picks the newest release older than the window below (`latest-version.mjs` reads npm only)        |
| `minimumReleaseAge: 4320` in `pnpm-workspace.yaml` | `exclude-newer = "3 days"` in `[tool.uv]`; Renovate's `minimumReleaseAge` stays set too                               |
| `packageManager` in `package.json`                 | `required-version` in `[tool.uv]`                                                                                     |
| `pnpm install --frozen-lockfile`                   | `uv sync --locked`; never `--frozen`, which skips the check that `uv.lock` matches `pyproject.toml`                   |
| `pnpm audit --audit-level=info`                    | `uv export --locked --no-emit-project` to a temp file, then `pip-audit --require-hashes --disable-pip --strict` on it |
| `pnpm dedupe --check`                              | nothing: one environment holds one version of each package                                                            |
| Security fix younger than 3 days                   | `exclude-newer-package = { <name> = false }` in `[tool.uv]` with a reason and a ticket to remove it                   |

Never edit `uv.lock` by hand. Renovate's `pep621` manager updates `pyproject.toml` and `uv.lock`;
packages that appear only in the lockfile move with lock file maintenance. The full setup is in the
`python-guidelines` skill.

## One exception: Bend 2

Bend 2 is young (no LTS line, many releases a week), and it is used for verification only, never at
runtime. It is pinned to one exact version and its archive's SHA-256, and so is Lean for the nightly
`--verdict` check. Update both by hand after reading the changelog. No other dependency gets an
exception; ask before treating one as such.

## Read a Renovate pull request

1. Read the release notes between the old and new version: breaking changes, deprecations, new
   warnings.
2. Confirm the aggregate `check` is green. Never merge a red or pending check.
3. Patch and minor updates merge on green, except GitHub Actions, the toolchain (Node, pnpm,
   TypeScript, Python, uv, ruff, mypy), `@corado-mx/*` packages and vendor skills: those, and every
   major, need a person's review. uv and ruff are pre-1.0, so any of their updates can break, and a
   new mypy can add errors.
4. Security fixes skip the waiting period but are never auto-merged.
5. If the update brings a warning, fix it in the same PR (below), or close the PR with the reason.

## Fix a warning at its cause

A warning is a bug report. Fix what causes it. Never raise a threshold, turn a strict setting off,
add an ignore rule, or hide output to make it pass.

| Warning                               | Fix at the cause                                                                                                                | Never                                                       |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Peer dependency missing or mismatched | move the package or its peer to versions that agree                                                                             | `strictPeerDependencies: false`, `peerDependencyRules`      |
| Engine does not match                 | move to the Node LTS line the package supports                                                                                  | `engineStrict: false`                                       |
| Deprecated package                    | upgrade the parent that pulls it in, or replace it                                                                              | ignore the deprecation                                      |
| Audit advisory                        | upgrade to the fixed version; if only a transitive pin can fix it, an `overrides` entry with a reason and a ticket to remove it | lower `--audit-level`, ignore the advisory                  |
| Build script not approved             | read what the script does, then approve it in the build allow list                                                              | turn off `strictDepBuilds`                                  |
| Duplicate versions                    | `pnpm dedupe`                                                                                                                   | leave them                                                  |
| Unused dependency (knip)              | remove it                                                                                                                       | add it to knip's ignore list                                |
| Lint warning                          | change the code                                                                                                                 | raise `--max-warnings`, or a disable comment with no reason |

CI fails on each of these: install (frozen lockfile, peers, engines, build scripts, trust level,
deprecations, any other warning in its output), lint (`--max-warnings=0`, unused disables), audit
(`pnpm audit --audit-level=info`), unused and duplicate dependencies (knip, `pnpm dedupe --check`),
and workflows (actionlint, zizmor, any warning annotation).

## Check

For every npm package and Node version you wrote, run the script with `--check <version>`; it reads
npm and nodejs.org only. Each must exit 0, except:

| Exception                                           | What `--check` says    | What to do instead                                               |
| --------------------------------------------------- | ---------------------- | ---------------------------------------------------------------- |
| An older release chosen to fit the runtime or peers | `not-latest`           | Name the newer release and why it does not fit in the PR body    |
| A security fix younger than 3 days                  | `too-new`              | Run with `--min-age-days 0`; it must exit 0. Never auto-merge it |
| Bend 2 and Lean                                     | not a registry package | Pinned by hand to an exact version and archive SHA-256           |

Then run, in the repo, and expect exit 0 with no warning in the output:

```sh
pnpm install --frozen-lockfile
pnpm audit --audit-level=info
pnpm dedupe --check
```

In a Python project, the script does not apply: `uv add` picked the versions under the cooldown.
Run `uv sync --locked` and the audit from the table above instead.

If one fails, fix the cause and run all of them again.
