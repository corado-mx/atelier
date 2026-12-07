---
name: github-actions
description: Writes, fixes and reviews GitHub Actions workflows and composite actions under the corado-mx rules (only GitHub-owned actions pinned to full SHAs, third-party tools from checksum-checked release binaries, permissions {} at the top, no persisted checkout credentials, untrusted input through env, pull_request over pull_request_target, one aggregate check job, concurrency, environments, OIDC, Renovate pins), then lints them with actionlint, zizmor and its own checker. Use when creating or editing anything under .github/, when a workflow fails to start, a required check reports the wrong result, runs go missing, or a workflow needs a security review. Not for fixing code that a CI job reports failing, promoting releases, or choosing package versions.
---

# GitHub Actions

corado-mx organizations allow only GitHub-owned actions and require every `uses:` to be pinned to a
full commit SHA. A workflow that breaks the policy fails before any step runs. Most other rules
below come from real incidents in atelier's own CI.

## Steps

1. **Read before editing.** Open every affected workflow, composite action and caller. For each job,
   write down its trust record: trigger, whether forks can start it, which revision it checks out,
   its permissions, its credentials and secrets, and every outside input (PR fields, refs, artifacts,
   caches, dispatch inputs). See [references/review.md](references/review.md).
2. **Apply every rule** in the table below. Open a rule's reference when you touch that area.
3. **Lint before pushing**: actionlint, zizmor and the checker (see "Check"). Fix each finding at
   its cause; never add an inline ignore.
4. **Name what only GitHub proves** (policy refusal, required checks, environment approval, OIDC,
   concurrency) and ask for a draft pull request run to see it.

## Rules

| Rule                                                                                                                                                                                         | Why                                                                                                 | Reference                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `uses:` names only `actions/*`, `github/*`, a local action or an org action, at a 40-character SHA with a `# vX.Y.Z` comment; reusable workflows too                                         | Org policy; anything else fails at startup. Tags move                                               | [pin-actions.md](references/pin-actions.md)                 |
| A third-party tool comes from its release archive: version and SHA-256 in `env:`, `curl -fsSL -o`, `sha256sum -c`, unpack in a temp folder                                                   | Third-party actions are refused; `npm i -g`, `pip install` and `curl \| sh` run unhashed code       | [release-binaries.md](references/release-binaries.md)       |
| `permissions: {}` at the top; each job grants only what it uses, with a comment on every grant other than `contents: read`                                                                   | The default token can write to the repository                                                       | [permissions.md](references/permissions.md)                 |
| `persist-credentials: false` on every checkout                                                                                                                                               | Otherwise the token stays in `.git/config` for every later step                                     | [persist-credentials.md](references/persist-credentials.md) |
| No `${{ }}` inside `run:` or a script body; pass values through `env:` and quote them                                                                                                        | Expressions expand before the shell runs, so a PR title becomes code                                | [untrusted-input.md](references/untrusted-input.md)         |
| Pull request code runs under `pull_request`, never `pull_request_target`, `workflow_run` or `issue_comment`                                                                                  | Those run with the base repository's token and secrets                                              | [triggers.md](references/triggers.md)                       |
| A secret other than `GITHUB_TOKEN` lives in an environment with required reviewers; only the job that needs it names that environment. An `if:` is not a gate                                | The PR's copy of the workflow can delete an `if:`; it cannot skip a reviewer                        | [environments.md](references/environments.md)               |
| Cloud and network access use OIDC (`id-token: write` on that one job), and the provider trusts only a `sub` pinned to the repository and environment; never a stored long-lived token        | Nothing long-lived to leak, and a pull request that grants itself `id-token: write` gets no access  | [oidc.md](references/oidc.md)                               |
| Each pull request workflow with several jobs has one `check` job: `needs` every job, `if: ${{ !cancelled() }}`, fails unless every result is `success`, then fails on any warning annotation | Without the `if`, a failed job skips `check`, and GitHub reports a skipped required check as passed | [gate.md](references/gate.md)                               |
| Concurrency: one group per ref with cancel on pull requests; one group per commit without cancel on `main`                                                                                   | A group keeps one pending run; a newer one replaces it, so queued `main` runs vanish                | [concurrency.md](references/concurrency.md)                 |
| gitleaks runs as `gitleaks git --log-opts="HEAD"`                                                                                                                                            | With full history fetched it scans every branch, so one branch's fixture fails every PR             | [gitleaks.md](references/gitleaks.md)                       |
| Container images are `name:tag@sha256:<digest>`                                                                                                                                              | The digest pins; the tag lets Renovate follow it                                                    | [container-images.md](references/container-images.md)       |
| Joining a tailnet uses the release binary and OIDC, not the Tailscale action                                                                                                                 | The action is third-party                                                                           | [tailnet.md](references/tailnet.md)                         |
| When two linters disagree, turn the narrower rule off in its config file, with a comment saying why and when to turn it back on                                                              | Inline ignores hide the next real finding                                                           | [linters.md](references/linters.md)                         |
| Renovate keeps every pin current: action SHAs with their comments, and each binary's version and SHA-256 together. Never auto-merge them                                                     | A pin nobody updates goes stale in silence                                                          | [renovate.md](references/renovate.md)                       |

## Choosing a trigger

| The workflow                      | Trigger                                                                                        | Token and secrets                                 |
| --------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Builds or tests pull request code | `pull_request`                                                                                 | Read-only token and no secrets for forks and bots |
| Checks the PR title               | its own workflow, `pull_request` with `edited`                                                 | Editing the title re-runs only this check         |
| Must use a secret on PR code      | `pull_request` plus an environment with required reviewers                                     | A person approves each run                        |
| Runs after merge or on a schedule | `push` to `main`, `schedule`                                                                   | Full repository rights; keep permissions minimal  |
| Comments or labels on a fork PR   | Split: `pull_request` builds an artifact; a `workflow_run` job reads it as data, never as code | Treat the artifact as untrusted input             |

## Reviewing a workflow

- Report rule breaks the linters and the checker print, with the rule and its fix. Do not restate a
  linter finding in your own words.
- Report an exploit only with all five parts: entry point, payload, how it runs, impact, and a
  sketch of the steps. Missing a part makes it "needs verification", not a finding.
- Rule breaks and exploits are separate. These are not exploitable on their own, so do not report
  them as exploits, but still report the rule break when a linter or the checker prints one:
  `${{ }}` in `if:`, `${{ }}` in a `with:` input other than a script body (`actions/github-script`'s
  `script:` is code), `secrets.*` passed through `env:`, a number such as
  `github.event.pull_request.number`, and `pull_request_target` in a job that reads nothing from
  the pull request (no checkout of its code, no PR fields, no artifacts from its runs).
- `actions/*` and `github/*` on tags break the pin rule like any other action.

## Check

Run all three from the repository root; each must exit 0 before you push:

```sh
actionlint                                   # needs shellcheck on PATH, or it skips run: scripts silently
zizmor --strict-collection --pedantic .github/   # add --gh-token for the online audits
node <this-skill-folder>/scripts/check-workflows.mjs .github --json
```

`check-workflows.mjs` covers what the linters do not: the owner and SHA of every `uses:` (reusable
workflows too), a version comment, `permissions: {}` at the top, `persist-credentials: false`, a
checksum check on every download that is unpacked or run, no download run by a shell, the `check`
gate, secrets only in jobs with an environment (no `secrets: inherit`), image tags and digests, gitleaks scoped to `HEAD`, and a `name:` on every step. It exits 1 and
names the rule for each failure; `--allow-owner <owner>` adds an allowed action owner and
`--gate <job>` names a gate job other than `check`.

The work is done when the three commands pass and the reply names what only a GitHub run can show.
