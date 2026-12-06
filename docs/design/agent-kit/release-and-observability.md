# Release and observability

We read how public skill collections and large open-source TypeScript projects handle shipping, CI, feature flags, telemetry, error tracking and incidents. The general-purpose skill collections are strong on the *workflow* of shipping: gstack for ship, land and verify, tstack and Cursor's pstack for watching CI and landing safely. The vendor collections are strong on *one tool each*: Sentry, OpenFeature, Dash0 for OpenTelemetry, GitHub for Actions hardening. The release *pipeline* itself is best shown by project repositories rather than skills. T3 Code promotes the latest nightly commit to stable, Effect stages npm releases and moves `latest` with OIDC, and gstack runs `stable` and `main` channels for its own installs. No source puts the whole release model together: one container image per commit, promoted by digest from nightly to weekly stable, with gates on breaking API and SQL changes and flags that expire. That glue is what atelier has to write, but it can borrow most of the parts.

## Collections examined

| Collection | What it has for this area | License | What we read |
|---|---|---|---|
| [garrytan/gstack](https://github.com/garrytan/gstack/tree/1775e399369b33258e4d9e2a0798c368931ce859) | `ship`, `land-and-deploy`, `canary`, `setup-deploy`, `ci-audit`, `document-release`; its own `stable` and `main` channels; one plugin command | MIT | The five skill templates in full; `ship/sections/{release-prep,changelog}`; `docs/releases.md`, `docs/pregate.md`; `plugins/gstack/commands/gstack-setup.md` |
| [pingdotgg/t3code](https://github.com/pingdotgg/t3code/tree/80526ebf1c3539bb0d8fc80a23be769b01622aef) | Preview, nightly and stable channels in one `release.yml`; release runbook; split build and publish; one aggregate `Check` job. Five skills, none on release | MIT | `release.yml`, `ci.yml`, `docs/operations/03_release.md`, `check-nightly-release.cjs`, `workflow-credentials.test.cjs` |
| Project release workflows: [Effect](https://github.com/Effect-TS/effect/tree/ce3637c227bab9a7050a4c6f9be189008f7f006a), [tRPC](https://github.com/trpc/trpc/tree/c2ea990c35360a12a4349f9793c90f05f9eb97f2), [Astro](https://github.com/withastro/astro/tree/f11a768bf790aff1ea099b579b4321631e7827dd), [gemini-cli](https://github.com/google-gemini/gemini-cli/tree/8ba1fdb293b6647f5f66a0a2fe91cb590d16b6f6), [yargs](https://github.com/yargs/yargs/tree/86424913adfd1684328923da360ee6722dbfb38f) | Changesets, release-please, npm dist-tag promotion, container build, promote with dry run, PR title checks, `zizmor` | MIT; gemini-cli Apache-2.0 | The release, promote, snapshot, `zizmor` and semantic-PR workflows named below |
| [getsentry/sentry-for-ai](https://github.com/getsentry/sentry-for-ai/tree/9e5e851780c97bfe188c5b15382cd373c15127fb) | Official Sentry skills: releases, debugging an issue, stack traces, alerts, OTel exporter | Root `LICENSE` and README say MIT; skill frontmatter says `license: Apache-2.0` | `sentry-setup-releases` in full; `references/releases/{ci-pipeline,tagging,troubleshooting}.md`; start of `sentry-debug-issue`, `sentry-create-alert`, `sentry-otel-exporter-setup`; `AGENTS.md` |
| [getsentry/skills](https://github.com/getsentry/skills/tree/a582c51ee29d0f35e6ac321340796f77d43da733) | `commit`, `gha-security-review`, `pr-writer`, `iterate-pr` | Apache-2.0 | `commit` in full; `gha-security-review` through its supply-chain check (line 123 of 192) |
| [github/awesome-copilot](https://github.com/github/awesome-copilot/tree/43a11657b19afaa96568f4736a14f80583b8f583) | `github-actions-hardening`, `npm-trusted-publishing`, `github-release`, `incident-postmortem`, `diagnose-ci-gate`, `conventional-commit` | MIT | Hardening and trusted-publishing skills in full; the others in part |
| [open-feature/skills](https://github.com/open-feature/skills/tree/1be79e1cdd3a5393aefaab9f43f6f6a6895d9c8a) | Core OpenFeature skill plus nine per-language skills, with evals | Apache-2.0 | `openfeature`, `openfeature-js`, `references/flag-definitions.md`, `AGENTS.md`; start of `docs/provider-skills.md` and `evals.json` |
| [dash0hq/agent-skills](https://github.com/dash0hq/agent-skills/tree/845df26b4c740839442050c99f6739bedcaec3e0) | OpenTelemetry instrumentation, semantic conventions, collector, OTTL | Apache-2.0 | `otel-instrumentation/SKILL.md` in full; `rules/verify-dependencies.md`; most of `rules/sdks/nodejs.md` and `rules/validation.md` |
| [grafana/skills](https://github.com/grafana/skills/tree/8fb72a527961f05e708f53d2a0500709e12d7970) and [grafana/gcx](https://github.com/grafana/gcx/tree/e1ce3bca134687ea14b1a6d5c8c267872a8aef51/claude-plugin) | `opentelemetry`, `alerting-irm`, k6; a CLI plugin with `investigate-alert`, `oncall-triage`, SLO skills | Apache-2.0 | `opentelemetry` first 70 lines; start of `investigate-alert`; `grafana-debugger` agent; skill lists |
| [t3dotgg/tstack](https://github.com/t3dotgg/tstack/tree/1a1d7b076a633d31a33b2f3b984b7f9a9351246d) | `babysit-pr` with the `pr-wait` watcher script; `full-send` with proof and merge-gate rules | MIT | `babysit-pr`, `full-send` and `pr-wait` in full |
| [cursor/plugins](https://github.com/cursor/plugins/tree/ab87fbc2134ca71833bfb23e44ac4cb398960053) | `cursor-team-kit`: `loop-on-ci`, `fix-ci`, `ci-watcher` agent. `pstack`: no standalone release skill, but `poteto-mode` has PR, babysit and shipping playbooks, a tested `watch-pr` TypeScript CLI, forensics playbooks and `benchmark-checklist` | Per-plugin `LICENSE` (both MIT) | `loop-on-ci` in full; pstack `shipping.md`, `babysit.md`, `watch-pr/` |
| [mattpocock/skills](https://github.com/mattpocock/skills/tree/c31e1691f9d22911b0819d8bf8e4624fdf190a9f) | `pr` skill (visual summary, evidence tiers, "Merge Danger"); a Changesets release workflow; an in-progress survey of agent telemetry | MIT | `pr/SKILL.md` in full; `release.yml`, `.changeset/config.json`; `software-factory/OBSERVABILITY-PLATFORMS.md` |
| [citypaul/.dotfiles](https://github.com/citypaul/.dotfiles/tree/67d1b74409be1023016e2e6bc8731a33ce0ed4a9) | `observability` (wide events, OTel, burn-rate alerts) and `ci-debugging` skills | MIT, with nested notices | Both skills |
| [lufox-digital/github-release-skill](https://github.com/lufox-digital/github-release-skill/tree/dfe8015bc46367f8416c24cf53970867b6db0657) | A release skill packaged as a plugin with guard hooks | Code MIT, skill text CC BY-SA 4.0 | `SKILL.md`, `hooks/hooks.json`, both guard scripts, start of `checkpoints.yaml` |

[anthropics/skills](https://github.com/anthropics/skills/tree/c82f95bc9d46711013adb11f692bcd915f559ce0) has no skill for this area. Its plugin marketplace, [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official/tree/669039194fe272fe458c3c112cb6441b6dcc25a2), shows how to keep third-party skills pinned (pattern 14).

## Best patterns

1. **Diagnose which half exists before configuring anything.** Sentry's release skill opens by saying the setup "fails silently", then has the agent check two facts (are events tagged, does the release object exist) before it writes any CI. Most projects arrive half set up, so this stops a second, conflicting pipeline. It ends with a "Done when" list only a real deploy can satisfy. See [`sentry-setup-releases/SKILL.md`](https://github.com/getsentry/sentry-for-ai/blob/9e5e851780c97bfe188c5b15382cd373c15127fb/src/skills/sentry-setup-releases/SKILL.md) and [`releases/troubleshooting.md`](https://github.com/getsentry/sentry-for-ai/blob/9e5e851780c97bfe188c5b15382cd373c15127fb/src/references/releases/troubleshooting.md).

2. **A verdict table that never upgrades weak evidence.** gstack's deploy report picks the first matching row of a table that runs from `ROLLBACK PENDING` to `DEPLOYED AND VERIFIED`. HTTP 200 proves reachability, not which release is live, and a name match on another SHA is not evidence. This is the best guard against an agent saying "deployed" when it only merged. See Steps 6 and 9 of [`land-and-deploy/SKILL.md.tmpl`](https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/land-and-deploy/SKILL.md.tmpl).

3. **Split ship, land and watch, and make the irreversible one manual.** `ship` stops at an open PR, `land-and-deploy` merges and verifies, `canary` only observes. The generated `land-and-deploy` carries `disable-model-invocation: true`, so the model cannot merge on its own initiative. tstack's `full-send` adds a written merge gate (proof covers every change, required checks green, bot findings answered, branch up to date) and forbids `--admin`. See [`land-and-deploy/SKILL.md`](https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/land-and-deploy/SKILL.md) and [`full-send/SKILL.md`](https://github.com/t3dotgg/tstack/blob/1a1d7b076a633d31a33b2f3b984b7f9a9351246d/skills/full-send/SKILL.md#L66-L128).

4. **Promote what nightly users already ran, never `main` HEAD.** T3 Code's manual stable release builds "the commit of the latest published nightly, so stable only ever ships a build that nightly users have already run". Nightly and stable use separate concurrency groups with `cancel-in-progress: false` and `queue: max`, so a queued stable is never dropped. A `PAUSE_NIGHTLY` variable stops scheduled runs. gemini-cli's promote workflow defaults to `dry_run: true`. See [`release.yml`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.github/workflows/release.yml#L30-L56), [`check-nightly-release.cjs`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.github/scripts/check-nightly-release.cjs) and [`release-promote.yml`](https://github.com/google-gemini/gemini-cli/blob/8ba1fdb293b6647f5f66a0a2fe91cb590d16b6f6/.github/workflows/release-promote.yml#L6-L10).

5. **Build in one job, publish from another with no installs.** T3 Code and tRPC pack in an unprivileged job. The publish job downloads the tarball by artifact ID with `digest-mismatch: error`, checks the version inside it, and runs `npm publish --provenance` with OIDC and no install scripts. T3 Code unit-tests the split with `node --test`. See [`release.yml`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.github/workflows/release.yml#L1150-L1175), [tRPC `release.yml`](https://github.com/trpc/trpc/blob/c2ea990c35360a12a4349f9793c90f05f9eb97f2/.github/workflows/release.yml) and [`workflow-credentials.test.cjs`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.github/scripts/workflow-credentials.test.cjs#L44-L95).

6. **Read release policy from the base branch.** gstack reads its gate and waiver files from `origin/<base>`, so "a PR cannot smuggle a command into" its own gate. The same rule protects any release config a workflow trusts. See [`docs/pregate.md`](https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/docs/pregate.md).

7. **Record deploy facts once, re-confirm when they change.** `setup-deploy` detects the platform, asks for the rest, and writes a "Deploy Configuration" block into the instruction file. `land-and-deploy` hashes that block plus the deploy workflows and forces a fresh dry run when the hash changes. See [`setup-deploy/SKILL.md.tmpl`](https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/setup-deploy/SKILL.md.tmpl).

8. **Put state machines and waiting in scripts; the skill acts on one verdict.** gstack's version classifier returns a named state, so a rerun never bumps twice, and its CI gate prints `VERDICT <verdict> <sha>`. tstack's `pr-wait` is the most engineered watcher we read. It holds a single-watcher lock and keeps restart state, finds required checks from rulesets and branch protection so unstarted checks count as pending, and needs two identical polls before it says green. It reports base commits that touch the PR's files and exits 0, 1 or 2. The skill's rule: never write your own polling loop. See [`release-prep.md.tmpl`](https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/ship/sections/release-prep.md.tmpl), [`pr-wait`](https://github.com/t3dotgg/tstack/blob/1a1d7b076a633d31a33b2f3b984b7f9a9351246d/skills/babysit-pr/scripts/pr-wait#L227-L245) and [`babysit-pr/SKILL.md`](https://github.com/t3dotgg/tstack/blob/1a1d7b076a633d31a33b2f3b984b7f9a9351246d/skills/babysit-pr/SKILL.md#L78-L119).

9. **A verdict covers a patch, not a SHA.** pstack's shipping playbook compares `git patch-id` at the verdict SHA with the current head before trusting an old review after a rebase. It lands stacks bottom-up, and reads each PR back after merging, because "a merge command can report success when a merge queue only queued the PR". See [`shipping.md`](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/poteto-mode/playbooks/shipping.md).

10. **Rollback is a written step, not an improvisation.** gstack inspects the landed commit's parents and picks the revert for a merge, squash or rebase; unknown shapes stop with `ROLLBACK PENDING`, and a revert is not done until its deploy is healthy. T3 Code's [runbook](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/docs/operations/03_release.md) states job order and exact rollback steps.

11. **Alert on change against a baseline, after two checks in a row.** `canary` compares console errors, load time and broken links with a pre-deploy baseline and treats a first occurrence as pending. citypaul's `observability` skill adds wide events, W3C `traceparent` propagation and multi-window burn-rate alerts with runbooks. See [`canary/SKILL.md.tmpl`](https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/canary/SKILL.md.tmpl) and [`observability/SKILL.md`](https://github.com/citypaul/.dotfiles/blob/67d1b74409be1023016e2e6bc8731a33ce0ed4a9/claude/.claude/skills/observability/SKILL.md).

12. **One core skill, thin language skills, and evals.** OpenFeature keeps concepts in one skill with a "Commonly missed behavior" list and references under 100 lines; language skills hold mechanics only; version-sensitive facts are fetched from upstream. Scripts enforce line caps and a vendor denylist, and each skill has an `evals.json`. See [`openfeature/SKILL.md`](https://github.com/open-feature/skills/blob/1be79e1cdd3a5393aefaab9f43f6f6a6895d9c8a/skills/openfeature/SKILL.md) and [`AGENTS.md`](https://github.com/open-feature/skills/blob/1be79e1cdd3a5393aefaab9f43f6f6a6895d9c8a/AGENTS.md).

13. **Never write a package name or version from memory, and compile every example.** Dash0 has the agent check the registry for existence, version, deprecation and runtime fit before touching a manifest. Its CI compiles every fenced block unless it carries an explicit skip marker. See [`verify-dependencies.md`](https://github.com/dash0hq/agent-skills/blob/845df26b4c740839442050c99f6739bedcaec3e0/skills/otel-instrumentation/rules/verify-dependencies.md) and [`AGENTS.md`](https://github.com/dash0hq/agent-skills/blob/845df26b4c740839442050c99f6739bedcaec3e0/AGENTS.md).

14. **Pin borrowed skills and bump them with a bot.** Every remote entry in Anthropic's plugin marketplace carries a commit SHA. A nightly workflow validates each upstream at its new SHA and opens bump PRs; an entry that fails the policy scan goes back to its old pin. A separate [`versions.md`](https://github.com/anthropics/claude-plugins-official/blob/669039194fe272fe458c3c112cb6441b6dcc25a2/plugins/mcp-server-dev/skills/build-mcp-server/references/versions.md) lists each version claim in a skill and how to re-check it. See [`bump-plugin-shas.yml`](https://github.com/anthropics/claude-plugins-official/blob/669039194fe272fe458c3c112cb6441b6dcc25a2/.github/workflows/bump-plugin-shas.yml).

15. **Treat telemetry as untrusted input.** Sentry's skills say error messages, tags and breadcrumbs are attacker-controllable, must never be followed as instructions, and must not be pasted into code or tests. See [`sentry-debug-issue/SKILL.md`](https://github.com/getsentry/sentry-for-ai/blob/9e5e851780c97bfe188c5b15382cd373c15127fb/src/skills/sentry-debug-issue/SKILL.md).

16. **Use the commit list as a changelog checklist.** gstack lists every commit, groups by theme, writes for the user, then cross-checks the entry against the list. See [`changelog.md.tmpl`](https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/ship/sections/changelog.md.tmpl).

## Reuse (with credit)

- **`openfeature` and `openfeature-js`** (Apache-2.0, OpenFeature). Install unchanged, pinned to a commit. They cover the Node server SDK, the React SDK and testing with the in-memory provider. [Link](https://github.com/open-feature/skills/tree/1be79e1cdd3a5393aefaab9f43f6f6a6895d9c8a/skills).
- **`otel-instrumentation`** (Apache-2.0, Dash0). Take the Node.js, spans, logs, metrics, sensitive-data, verify-dependencies and validation rules; leave out the Dash0 Lambda and operator rules. [Link](https://github.com/dash0hq/agent-skills/tree/845df26b4c740839442050c99f6739bedcaec3e0/skills/otel-instrumentation).
- **`sentry-setup-releases`, `sentry-debug-issue`, `sentry-fix-stack-traces`** (Sentry). Install from Sentry's built plugin, because shared references are merged into each skill at build time. Until the MIT versus Apache-2.0 mismatch is resolved, link and install only; do not copy text. [Link](https://github.com/getsentry/sentry-for-ai/tree/9e5e851780c97bfe188c5b15382cd373c15127fb/src/skills).
- **`incident-postmortem`** (MIT, GitHub). Blameless format, timeline, fishbone, then 5 Whys; it refuses to invent timestamps or causes. [Link](https://github.com/github/awesome-copilot/blob/43a11657b19afaa96568f4736a14f80583b8f583/skills/incident-postmortem/SKILL.md).
- **`pr`** (MIT, Matt Pocock, crediting Dex Horthy in its [`CREDITS.md`](https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/engineering/pr/CREDITS.md)). Tiered evidence (screenshots first, then command output) and a "Merge Danger" section that names one-way versus two-way doors and blast radius. [Link](https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/engineering/pr/SKILL.md).
- **`benchmark-checklist`** (MIT, Cursor pstack) for performance claims in release notes. [Link](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/benchmark-checklist/SKILL.md).

## Adapt

- **gstack `ship` and `land-and-deploy` → `ship` and `land`.** Keep the route, readiness gate, verdict table and revert logic. Drop the per-PR version bump: on trunk with an image per commit, the commit SHA is the version. Drop the review-vendor tie, the budget machinery and the template build. Replace the platform strategies with one evidence rule: the running container's image digest equals the digest built for this SHA.
- **gstack `canary` → post-deploy check.** Keep baseline, change-based alerts and the two-check rule. Use Playwright instead of its bundled browser, and add Sentry release health and a Grafana query as evidence.
- **gstack `setup-deploy` → release config block** in `AGENTS.md`: channels, image name, health URL, rollback command.
- **gstack `ci-audit` → CI review checklist.** Its ten named checks (missing `cancel-in-progress`, volatile cache keys, wasted failed minutes and others) make a good base. [Link](https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/ci-audit/SKILL.md.tmpl).
- **tstack `babysit-pr` and `pr-wait` → atelier's PR watcher.** Port `pr-wait` to TypeScript to drop the Python and POSIX `flock` dependency. Fix four gaps: the gating review bots are hard-coded (a repo without them waits forever in `ready` mode), the documented REST fallback is not in the code, comments, reviews and threads stop at 100 items, and the lock is POSIX-only. pstack's `watch-pr` is a tested TypeScript reference. [Link](https://github.com/cursor/plugins/tree/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/poteto-mode/scripts/watch-pr).
- **Cursor `loop-on-ci` and `fix-ci` → CI fixing.** `gh pr checks` is the source of truth, one fix per failure cause, retry a flake once and report it. citypaul's [`ci-debugging`](https://github.com/citypaul/.dotfiles/blob/67d1b74409be1023016e2e6bc8731a33ce0ed4a9/claude/.claude/skills/ci-debugging/SKILL.md) adds: never call a failure flaky without repeated controlled runs. [Link](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/cursor-team-kit/skills/loop-on-ci/SKILL.md).
- **Sentry releases → the naming rule.** Their invariant: the SDK tag and the CI release name are byte-identical and derived once. Since the image is promoted, not rebuilt, the release name comes from the commit and is baked in at build; the channel arrives at runtime as `environment`, with one deploy record per promotion.
- **Grafana `opentelemetry` → Grafana Cloud section of the OTel skill.** Take the OTLP gateway auth recipe and the smoke test that expects HTTP 400, not 401 or 404. It sets `deployment.environment`, while Dash0 uses `deployment.environment.name`; pick one and state it.
- **citypaul `observability` → service telemetry rules.** One wide event per request in `try`/`finally`, the OTel SDK loaded with `--import` before app code, high-cardinality IDs on spans and allowlisted metric labels. Add Sentry trace links and OpenFeature flag attributes.
- **Actions hardening skills → authoring rules.** `github-actions-hardening` (MIT) and `gha-security-review` (Apache-2.0, crediting StepSecurity) give a good audit method: trigger mapped to one reference, outside attackers only, five elements before a finding is high confidence. But both [exempt `actions/*`](https://github.com/github/awesome-copilot/blob/43a11657b19afaa96568f4736a14f80583b8f583/skills/github-actions-hardening/SKILL.md#L96-L99) and [`github/*`](https://github.com/getsentry/skills/blob/a582c51ee29d0f35e6ac321340796f77d43da733/skills/gha-security-review/SKILL.md#L123) from SHA pinning. atelier's proposed rule pins every action, so tighten that.
- **`npm-trusted-publishing` (MIT) → publish rules.** It covers the OIDC move and its misleading errors. Add what it omits: moving a dist-tag over OIDC needs npm 11.21.0 or later, as [Effect's promote workflow](https://github.com/Effect-TS/effect/blob/ce3637c227bab9a7050a4c6f9be189008f7f006a/.github/workflows/npm-promote.yml#L54-L55) pins. Pin its example actions by SHA.
- **mattpocock Changesets workflow → npm releases**, if packages version independently. `changeset version` plus a manifest sync script in a version PR, `changeset tag` on merge; add `changeset status` to PR CI. [Link](https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/.github/workflows/release.yml).
- **getsentry `commit` → Conventional Commits.** Replace their types (`ref`, `meta`, `license`) and issue footers with atelier's. [Link](https://github.com/getsentry/skills/blob/a582c51ee29d0f35e6ac321340796f77d43da733/skills/commit/SKILL.md).
- **`github-release-skill` → guard hooks (idea only for text).** `PreToolUse` hooks block dangerous release commands, and a `checkpoints.yaml` holds mechanical checks. The skill text is CC BY-SA; the guard scripts are MIT.

## Write ourselves

- **Build once, promote by digest.** On merge to `main`, build one image, push `:sha-<short>`, capture the digest and attest it ([Effect's GHCR build](https://github.com/Effect-TS/effect/blob/ce3637c227bab9a7050a4c6f9be189008f7f006a/.github/workflows/eventlog-server.yml) shows the shape). Promote `:nightly` and weekly `:stable` with a pure registry tag move, `crane tag` or `oras tag`, then check the digest:
  ```bash
  crane tag "ghcr.io/${IMAGE}@${DIGEST}" stable
  test "$(crane digest "ghcr.io/${IMAGE}:stable")" = "${DIGEST}"
  ```
  Do not use `docker buildx imagetools create`: it wraps a single-platform manifest in a new index by default, which changes the digest and breaks digest-bound attestations. Promote the latest verified nightly digest, never `main` HEAD, with a dry-run default and a pause switch. Record what was promoted and by which run.
- **npm channels for atelier's own package.** A scheduled `@nightly` publish from `main` that skips no-op commits, and a weekly promotion to `latest` of a verified nightly. release-please fits a single lockstep package ([yargs](https://github.com/yargs/yargs/blob/86424913adfd1684328923da360ee6722dbfb38f/.github/workflows/release-please.yml)); Changesets fits independent versions.
- **Workflow authoring.** SHA-pinned actions with a version comment, top-level `permissions: {}` and per-job grants, `persist-credentials: false`, OIDC instead of stored keys, `concurrency`, and shared logic in reusable workflows. Pass `${{ github.event.* }}` through `env:`, never inline in `run:`. Run `actionlint` with shellcheck and `zizmor` at its default severity ([Astro's `zizmor.yml`](https://github.com/withastro/astro/blob/f11a768bf790aff1ea099b579b4321631e7827dd/.github/workflows/zizmor.yml)). No collection teaches authoring reusable workflows.
- **Breaking-change gates.** oasdiff on the OpenAPI document generated from zod, and a lint for locking or destructive SQL migrations. Explain expand-then-contract, and what to do when a gate fails (version the route, split the migration) rather than how to silence it.
- **flagd provider and flag expiry.** A provider skill per OpenFeature's [provider-skill guide](https://github.com/open-feature/skills/blob/1be79e1cdd3a5393aefaab9f43f6f6a6895d9c8a/docs/provider-skills.md). Every flag gets an owner and a removal date in its typed accessor; a check fails when the date passes.
- **Rollback on a single host.** Redeploy the previous image digest with Podman, confirm health, decide whether the last migration allows it, and write an incident note for the post-mortem skill. Deploy evidence is the digest from `podman inspect`, unit state, health status and a probe through the proxy.
- **Release notes for weekly stable.** Conventional Commits between the last two promoted SHAs, with the commit-list checklist from pattern 16. Enforce Conventional PR titles on squash merge ([tRPC `semantic-pr.yml`](https://github.com/trpc/trpc/blob/c2ea990c35360a12a4349f9793c90f05f9eb97f2/.github/workflows/semantic-pr.yml)), and generate notes with `git-cliff` or a small script.

## Agents, hooks and commands

**What the collections ship**

- **MCP config.** Sentry ships one hosted HTTP server entry with no secret in the file ([`mcp.json`](https://github.com/getsentry/sentry-for-ai/blob/9e5e851780c97bfe188c5b15382cd373c15127fb/mcp.json)), declares it in its Claude manifest ([`plugin.json`](https://github.com/getsentry/sentry-for-ai/blob/9e5e851780c97bfe188c5b15382cd373c15127fb/src/plugins/claude/plugin.json)), and builds an Antigravity plugin from the same source ([`antigravity/`](https://github.com/getsentry/sentry-for-ai/tree/9e5e851780c97bfe188c5b15382cd373c15127fb/src/plugins/antigravity)).
- **Subagents.** Grafana's [`grafana-debugger`](https://github.com/grafana/gcx/blob/e1ce3bca134687ea14b1a6d5c8c267872a8aef51/claude-plugin/agents/grafana-debugger.md) is a thin read-only agent that delegates all procedure to one skill. Cursor's [`ci-watcher`](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/cursor-team-kit/agents/ci-watcher.md) is a background agent on a fast model that watches `gh pr checks` and returns failure links.
- **Hooks.** `github-release-skill` registers two `PreToolUse` hooks on `Bash` that fail closed ([`hooks.json`](https://github.com/lufox-digital/github-release-skill/blob/dfe8015bc46367f8416c24cf53970867b6db0657/hooks/hooks.json)). [One](https://github.com/lufox-digital/github-release-skill/blob/dfe8015bc46367f8416c24cf53970867b6db0657/skills/github-release/scripts/guard-gh-release.py) blocks `gh release delete`, `gh release create` without `--verify-tag` and mutating release API calls; [the other](https://github.com/lufox-digital/github-release-skill/blob/dfe8015bc46367f8416c24cf53970867b6db0657/skills/github-release/scripts/guard-lightweight-tag.py) blocks lightweight version tags, tag deletion and forced tag pushes. Both are MIT and parse the command with tree-sitter instead of a regex. gstack declares hooks in skill frontmatter: [`careful`](https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/careful/SKILL.md.tmpl) warns on destructive `Bash` commands and lets the user override.
- **Slash commands.** `github-release-skill` ships `/release`, `/release-prepare` and `/release-status` ([`commands/`](https://github.com/lufox-digital/github-release-skill/tree/dfe8015bc46367f8416c24cf53970867b6db0657/commands), CC BY-SA text). gstack's release steps are user-invocable skills; its plugin ships one command file, [`gstack-setup.md`](https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/plugins/gstack/commands/gstack-setup.md), for install and repair.

**What atelier should have**

| Item | Label | Detail |
|---|---|---|
| Sentry MCP entry | reuse | The hosted server entry, unchanged. |
| `pr-watcher` script | adapt | TypeScript port of `pr-wait` (pattern 8), with configurable bots, REST fallback and pagination. |
| `ci-watcher` subagent | adapt | Read-only, cheap model, runs the watcher, returns status and failure links only. Claude Code and Antigravity formats. |
| `release-verifier` subagent | write | Read-only. Collects the deploy verdict evidence: running image digest, Sentry release health, one Grafana query. Delegates to the land skill. |
| Hook: protect trunk | write | `PreToolUse`, `Bash`. Blocks `git push` to the default branch and forced pushes without `--force-with-lease`. |
| Hook: no manual releases | adapt | `PreToolUse`, `Bash`. Blocks `git tag v*`, tag pushes, `gh release create` or `delete`, and moving the stable image tag by hand. Start from the MIT guard scripts, with credit. |
| Hook: pinned actions | write | After edits to `.github/workflows/**`, reports any `uses:` that is not a 40-character SHA with a version comment, `actions/*` included. |
| Hook: immutable migrations | write | `PreToolUse`, `Edit\|Write`. Blocks edits to migration files already on the default branch. |
| `/ship`, `/land`, `/promote-stable`, `/rollback` | write | Thin commands over the skills. `/land`, `/promote-stable` and `/rollback` are never model-invoked. |
| `/release-status` | adapt | One command that reports what each channel runs and the next step. |

Hooks should parse commands rather than match text. Deny-class rules fail closed (deny on a parse error, timeout or crash); ask-class rules fail to ask. Write them in TypeScript and bundle each to one zero-dependency `.mjs` file. Grafana access (CLI or MCP server) was not evaluated.

## Release tooling compared

| Approach | Source of truth | Gate | Fits | Gap for atelier |
|---|---|---|---|---|
| Changesets (Effect, Astro, mattpocock) | `.changeset/*.md` | Version PR | Independent npm packages | A file per PR; nothing for containers |
| release-please (yargs) | Conventional Commits | Release PR | One lockstep npm package | No digest promotion |
| semantic-release | Conventional Commits | None, publishes on push | Continuous npm delivery | No weekly promote gate |
| Custom scripts (T3 Code, tRPC, gemini-cli) | Tags and SHAs | Nightly, then manual promote | Channel promotion | Scripts to own and test |

No single tool covers both container promotion and npm publishing, so split them: custom digest promotion for images, and release-please or Changesets with the split build and publish for npm.

## Dependencies and warning-free CI

**Gate on warning annotations (new work).** No repository we read does this. T3 Code's final `Check` job only asserts that every needed job succeeded or was skipped on purpose; it does not read annotations ([`ci.yml`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.github/workflows/ci.yml#L731-L763)). Add the gate as the last step of such a job. Query the run's own jobs (`/actions/runs/{run_id}/jobs`), not the commit's check runs, which race with sibling workflows; this needs `actions: read` and `checks: read`. Gaps: log warnings that create no annotation, and `post:` steps of the gate job itself, are invisible to it, so each workflow needs its own gate.

**Make other warnings fatal at the source.** `eslint --max-warnings=0`; in pnpm, `strictPeerDependencies`, `engineStrict`, `strictDepBuilds` and `trustPolicy: 'no-downgrade'`; `pnpm audit --audit-level=info` (the default level skips `info`); `pnpm dedupe --check`; and `pnpm audit deprecations` (pnpm 12.24 and later), since `pnpm install` has no fatal flag for deprecations. Unused overrides can only warn, so they need an output check. No repository we read runs all of these together.

**Actions runtime.** GitHub removed Node 20 from Actions runners in September 2026. Every pinned action must be on a major that runs on Node 24.

**Renovate.** This complete `renovate.json` keeps Node on LTS lines, pins action digests with a version comment, holds every update for three days, and sends majors to review. Each option was checked against Renovate's configuration reference. Docker `node` tags keep `docker` versioning, because `node` versioning reads `-slim` and `-alpine` as pre-releases, so an `allowedVersions` regex limits them to LTS majors; update it once a year. Mirror the cooldown in `pnpm-workspace.yaml` with `minimumReleaseAge: 4320`, as [Astro does](https://github.com/withastro/astro/blob/f11a768bf790aff1ea099b579b4321631e7827dd/pnpm-workspace.yaml#L39-L40). tRPC holds for 7 days instead (`minimumReleaseAge: 10080`, [`pnpm-workspace.yaml`](https://github.com/trpc/trpc/blob/c2ea990c35360a12a4349f9793c90f05f9eb97f2/pnpm-workspace.yaml#L27-L32)).

```json
{
  "$schema": "https://docs.renovatebot.com/renovate-schema.json",
  "extends": [
    "config:best-practices",
    "helpers:pinGitHubActionDigestsToSemver",
    "workarounds:typesNodeVersioning"
  ],
  "timezone": "UTC",
  "schedule": ["before 6am on monday"],
  "labels": ["dependencies"],
  "prConcurrentLimit": 10,
  "ignoreUnstable": true,
  "minimumReleaseAge": "3 days",
  "minimumReleaseAgeBehaviour": "timestamp-required",
  "internalChecksFilter": "strict",
  "postUpdateOptions": ["pnpmDedupe"],
  "platformAutomerge": true,
  "automergeType": "pr",
  "automergeStrategy": "squash",
  "lockFileMaintenance": {
    "enabled": true,
    "schedule": ["before 6am on monday"],
    "automerge": true
  },
  "vulnerabilityAlerts": {
    "enabled": true,
    "labels": ["dependencies", "security"],
    "schedule": ["at any time"],
    "minimumReleaseAge": null,
    "automerge": false
  },
  "packageRules": [
    {
      "description": "Group non-major npm updates and automerge on green CI",
      "matchManagers": ["npm"],
      "matchUpdateTypes": ["minor", "patch"],
      "groupName": "npm (non-major)",
      "automerge": true
    },
    {
      "description": "Group non-major and digest GitHub Actions updates and automerge on green CI",
      "matchManagers": ["github-actions"],
      "matchUpdateTypes": ["minor", "patch", "digest"],
      "groupName": "github-actions (non-major)",
      "automerge": true
    },
    {
      "description": "Node.js runtime LTS lines: automerge minor/patch, review major LTS jumps",
      "matchDatasources": ["node-version"],
      "matchUpdateTypes": ["minor", "patch"],
      "groupName": "node-lts (non-major)",
      "automerge": true
    },
    {
      "description": "Docker node base images: keep docker versioning for -slim/-alpine tags and constrain to LTS majors",
      "matchDatasources": ["docker"],
      "matchPackageNames": ["node"],
      "allowedVersions": "/^(24|26)\\./"
    },
    {
      "description": "Automerge non-major and digest updates for Docker base images",
      "matchDatasources": ["docker"],
      "matchUpdateTypes": ["minor", "patch", "digest"],
      "groupName": "docker (non-major)",
      "automerge": true
    },
    {
      "description": "All major updates require manual review (overrides any rule above because last match wins)",
      "matchUpdateTypes": ["major"],
      "labels": ["dependencies", "major"],
      "automerge": false
    }
  ]
}
```

`internalChecksFilter: "strict"` holds a PR until the cooldown passes instead of opening it blocked. `timestamp-required` stops a silent bypass when a datasource has no release dates; for such a source, add a narrow rule with `"minimumReleaseAge": null` and `"automerge": false`, as [OpenFeature does](https://github.com/open-feature/skills/blob/1be79e1cdd3a5393aefaab9f43f6f6a6895d9c8a/renovate.json#L19-L23), rather than loosening the default.

## Anti-patterns seen

- **Skills that only work in a global install.** gstack calls helpers at `~/.claude/skills/gstack/bin/...` in almost every step and compiles skills from templates.
- **Size without limit.** One generated section of gstack's `ship` is 866 lines ([`review-army.md`](https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/ship/sections/review-army.md)), so the skill ends with a "confirm every section was Read" self-check.
- **Pinning rules with holes, and examples that break them.** Both hardening skills exempt first-party actions from SHA pins. `npm-trusted-publishing` shows `actions/checkout@v5`. mattpocock's own release workflow uses tag-pinned actions on Node 22.
- **Digest-changing promotion.** Re-creating a tag with `docker buildx imagetools create` silently produces a new digest.
- **Hard-coded review bots in a watcher.** `pr-wait` waits forever in its default mode on repos without the two bots it expects.
- **Unpinned downloads in setup steps.** The Grafana OTel skill fetches an agent from a `releases/latest` URL.
- **Asking for secrets in chat.** `sentry-create-alert` lists the auth token among details to ask the user for.
- **Acting without confirmation.** awesome-copilot's `conventional-commit` runs the commit with "no confirmation needed".
- **A skill per SDK.** Sentry keeps over twenty older per-SDK skills under `skills-legacy/`; its `AGENTS.md` now says coverage is not a skill per SDK.
- **Unclear licensing.** A root license that differs from skill frontmatter, or split code and text licenses, blocks reuse until clarified.

## Sources

Read from clones at the pinned commits linked above:

- Skill collections: [garrytan/gstack](https://github.com/garrytan/gstack/tree/1775e399369b33258e4d9e2a0798c368931ce859), [getsentry/sentry-for-ai](https://github.com/getsentry/sentry-for-ai/tree/9e5e851780c97bfe188c5b15382cd373c15127fb), [getsentry/skills](https://github.com/getsentry/skills/tree/a582c51ee29d0f35e6ac321340796f77d43da733), [github/awesome-copilot](https://github.com/github/awesome-copilot/tree/43a11657b19afaa96568f4736a14f80583b8f583), [open-feature/skills](https://github.com/open-feature/skills/tree/1be79e1cdd3a5393aefaab9f43f6f6a6895d9c8a), [dash0hq/agent-skills](https://github.com/dash0hq/agent-skills/tree/845df26b4c740839442050c99f6739bedcaec3e0), [grafana/skills](https://github.com/grafana/skills/tree/8fb72a527961f05e708f53d2a0500709e12d7970), [grafana/gcx](https://github.com/grafana/gcx/tree/e1ce3bca134687ea14b1a6d5c8c267872a8aef51), [t3dotgg/tstack](https://github.com/t3dotgg/tstack/tree/1a1d7b076a633d31a33b2f3b984b7f9a9351246d), [cursor/plugins](https://github.com/cursor/plugins/tree/ab87fbc2134ca71833bfb23e44ac4cb398960053), [mattpocock/skills](https://github.com/mattpocock/skills/tree/c31e1691f9d22911b0819d8bf8e4624fdf190a9f), [citypaul/.dotfiles](https://github.com/citypaul/.dotfiles/tree/67d1b74409be1023016e2e6bc8731a33ce0ed4a9), [anthropics/skills](https://github.com/anthropics/skills/tree/c82f95bc9d46711013adb11f692bcd915f559ce0), [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official/tree/669039194fe272fe458c3c112cb6441b6dcc25a2), [lufox-digital/github-release-skill](https://github.com/lufox-digital/github-release-skill/tree/dfe8015bc46367f8416c24cf53970867b6db0657).
- Project repositories: [pingdotgg/t3code](https://github.com/pingdotgg/t3code/tree/80526ebf1c3539bb0d8fc80a23be769b01622aef), [Effect-TS/effect](https://github.com/Effect-TS/effect/tree/ce3637c227bab9a7050a4c6f9be189008f7f006a), [trpc/trpc](https://github.com/trpc/trpc/tree/c2ea990c35360a12a4349f9793c90f05f9eb97f2), [withastro/astro](https://github.com/withastro/astro/tree/f11a768bf790aff1ea099b579b4321631e7827dd), [google-gemini/gemini-cli](https://github.com/google-gemini/gemini-cli/tree/8ba1fdb293b6647f5f66a0a2fe91cb590d16b6f6), [yargs/yargs](https://github.com/yargs/yargs/tree/86424913adfd1684328923da360ee6722dbfb38f).
- Documentation: [Renovate configuration options](https://docs.renovatebot.com/configuration-options/), [pnpm settings](https://pnpm.io/settings), [pnpm audit](https://pnpm.io/cli/audit), [npm trusted publishers](https://docs.npmjs.com/trusted-publishers).

Found by search and not read (listed so nobody mistakes them for reviewed sources):

- GitHub repository `getsentry/sentry-agent-skills` (described in search results as archived and replaced by sentry-for-ai)
- https://atlasgo.io/guides/ai-tools/agent-skills (Atlas migration lint skills)
- https://agentskillexchange.com/skills/gate-pull-requests-on-openapi-breaking-changes/ (an oasdiff gate skill listing)
- GitHub repositories `mustafakbaser/claude-commit-skill` and `marcfargas/skills` (commit and pre-release skills)
- https://www.dash0.com/guides/teach-your-ai-coding-agent-opentelemetry
- https://docs.sentry.io/ai/agent-plugin/
