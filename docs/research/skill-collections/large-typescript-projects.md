# Large open-source TypeScript projects

We read the configuration files, workflows, agent instructions and test folders of eight large TypeScript repositories, with T3 Code studied most deeply. The headline finding: the best-run projects turn every review rule into a machine check that lives in the repo (a lint rule, a compiler flag, a workflow, a budget file or a verifier script), and they keep agent instruction files short by pointing at those checks. Most of atelier's proposed conventions match what these projects do. Three need a change: JSDoc on every private member has no precedent, the PR size gate should count effective lines, and `enum` is better banned by the compiler than by lint. On dependencies, six of eight projects use a release cooldown, only one auto-merges updates, and none fails CI on every warning. atelier's "LTS safe" policy is stricter than all of them, its auto-merge rule is looser than all but one, and its zero-warning pipeline is new work that pnpm now makes mostly native.

## Projects examined

All links are pinned to the commit we read. The exact files are listed under Sources.

| Project | What we read | License |
| --- | --- | --- |
| [pingdotgg/t3code](https://github.com/pingdotgg/t3code/tree/80526ebf1c3539bb0d8fc80a23be769b01622aef) | Agent files, 5 skills, most of its 30 workflows and their scripts, lint, knip and TypeScript config, internal docs, evals | MIT (code only; the brand has a separate trademark file) |
| [Effect-TS/effect](https://github.com/Effect-TS/effect/tree/ce3637c227bab9a7050a4c6f9be189008f7f006a) | Agent file, 2 skills, lint, format and TypeScript config, Changesets config, 5 workflows | MIT |
| [withastro/astro](https://github.com/withastro/astro/tree/f11a768bf790aff1ea099b579b4321631e7827dd) | Agent file, testing reference, skill evals, lint, knip, TypeScript and Renovate config, 4 workflows | MIT |
| [trpc/trpc](https://github.com/trpc/trpc/tree/c2ea990c35360a12a4349f9793c90f05f9eb97f2) | Agent file, lint and format config, Renovate and merge bot config, 4 workflows, packed-tarball check | MIT |
| [vercel/ai](https://github.com/vercel/ai/tree/768cd3ac4d4940cfe989a32d48dd3701d2ab835e) | Agent file, guidelines and verifiers, contributing guides, 3 workflows, tarball tests | Apache-2.0 |
| [shadcn-ui/ui](https://github.com/shadcn-ui/ui/tree/e4734c7c1a09272e5fad0713cee2b35979eedad4) | Release guide, merge and commit config, CLI commands and preflights (workflows not read) | MIT |
| [cloudflare/workers-sdk](https://github.com/cloudflare/workers-sdk/tree/4e2992a00ebaf2e3eff394de3449de7e79c9df37) | Root and Wrangler agent files, review guide, check scripts, vouch workflow, PR validator | MIT OR Apache-2.0 |
| [google-gemini/gemini-cli](https://github.com/google-gemini/gemini-cli/tree/8ba1fdb293b6647f5f66a0a2fe91cb590d16b6f6) | Agent file, scripts, ESLint config, 5 workflows, release guide | Apache-2.0 |

workers-sdk and Gemini CLI are here because atelier ships a CLI: Wrangler is a CLI that is also a library, and Gemini CLI runs nightly, preview and stable channels on npm. All eight licenses allow reuse with credit.

## Repo and package layout

- **`apps/` plus `packages/`, with tooling as workspace members.** T3 Code lists `apps/*`, `packages/*`, `scripts`, `evals`, `infra/*` and its own lint plugin as workspaces in [`pnpm-workspace.yaml`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/pnpm-workspace.yaml).
- **Contracts, ports, adapters and fakes as separate packages.** T3 Code keeps wire contracts in `packages/contracts` (depends only on `effect`), ports in `*-core` packages, adapters that depend only on core and contracts, and test fakes in `*-testing` packages used only as dev dependencies. [`packages/shared/package.json`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/packages/shared/package.json) declares 186 subpath exports and no barrel.
- **Scripts are importable.** T3 Code's [`17_scripts.md`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/docs/internals/17_scripts.md) requires each script to export its core functions and to guard execution behind `if (import.meta.main)`. Wrangler's `src/cli.ts` is both the build entry and the library API ([`packages/wrangler/AGENTS.md`](https://github.com/cloudflare/workers-sdk/blob/4e2992a00ebaf2e3eff394de3449de7e79c9df37/packages/wrangler/AGENTS.md)).
- **Structure rules as data.** vercel/ai checks that every package has the required files with [`konsistent.json`](https://github.com/vercel/ai/blob/768cd3ac4d4940cfe989a32d48dd3701d2ab835e/.github/konsistent.json).
- **The CLI parser lags.** Wrangler (`^17.7.2`, bundled as a dev dependency) and Gemini CLI (`17.7.2`) are on yargs 17, which yargs' [release policy](https://github.com/yargs/yargs/blob/86424913adfd1684328923da360ee6722dbfb38f/docs/release-policy.md) marks end of life since 2026-05-28. T3 Code's CLI uses `effect/cli` from Effect 4.2.0 ([`binCli.ts`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/apps/server/src/binCli.ts)), a module its authors tag unstable, pinned exactly. A command layer of your own in front of the parser makes these lags survivable.

Best: T3 Code for apps, workers-sdk for a CLI that is also a library.

## Agent instruction files

- **`AGENTS.md` is the source; `CLAUDE.md` is one line.** T3 Code's [`CLAUDE.md`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/CLAUDE.md) holds only `@AGENTS.md`; workers-sdk does the same. Effect links `.agents/AGENTS.md` to the root in a `prepare` script ([`setup-agents.mjs`](https://github.com/Effect-TS/effect/blob/ce3637c227bab9a7050a4c6f9be189008f7f006a/scripts/setup-agents.mjs)).
- **Skills live in `.agents/skills`, and `.claude/skills` is a symlink.** T3 Code, tRPC and vercel/ai all do this. T3 Code has four repo-internal skills there and keeps the one skill it ships to users apart in [`skills/t3-workflows`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/skills/t3-workflows/SKILL.md).
- **One root guide, or one per package.** T3 Code has a single 157-line [`AGENTS.md`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/AGENTS.md). It opens with product values, a note from the founder and terminology, then "The three ways to hurt yourself" (line 48) and "Hit every surface". Sections on dev servers, verifying, evals, pull requests and docs follow, then a table that maps each code area to the internal doc to read first (line 124). workers-sdk instead has nine nested `AGENTS.md` files, one per package.
- **A validation table by change type.** Effect's [`AGENTS.md`](https://github.com/Effect-TS/effect/blob/ce3637c227bab9a7050a4c6f9be189008f7f006a/.agents/AGENTS.md) maps each kind of change to the narrowest commands that cover it, and forbids the bare watch-mode `pnpm test`.
- **Point at config; do not copy it.** workers-sdk says copied versions, rule lists and counts become stale ([`AGENTS.md`](https://github.com/cloudflare/workers-sdk/blob/4e2992a00ebaf2e3eff394de3449de7e79c9df37/AGENTS.md)).
- **Guidelines with verifiers.** vercel/ai stores scoped rules in [`.agents/guidelines`](https://github.com/vercel/ai/blob/768cd3ac4d4940cfe989a32d48dd3701d2ab835e/.agents/guidelines/guidelines-and-verifiers.md). Each file has `fileMatcher` globs, stable rule IDs, a severity, and at most one deterministic verifier script. `pnpm run-verifiers --modified` checks only changed files.
- **A budget for agent context.** T3 Code commits the byte size of its always-loaded agent text in [`agentContextBudget.json`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/apps/server/src/provider/agentContextBudget.json). A test keeps the file equal to the measured size, and [`agent-context-budget.yml`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.github/workflows/agent-context-budget.yml) fails a PR that raises a value unless a maintainer adds the `agent-context-increase` label.
- **Evals for model-facing text.** T3 Code's [`evals/README.md`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/evals/README.md) requires a case that fails on the old text before a fix, and control cases that catch overcorrection. Astro keeps `evals/evals.json` beside each skill and validates every manifest without calling a model ([`.agents/evals/README.md`](https://github.com/withastro/astro/blob/f11a768bf790aff1ea099b579b4321631e7827dd/.agents/evals/README.md)). Both keep paid model runs out of CI.

Best: T3 Code. Its context budget and evals are the strongest ideas here for a skills repo.

## CI lanes and release automation

- **One required check that aggregates the rest.** T3 Code's [`ci.yml`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.github/workflows/ci.yml) has a `changes` job that maps changed files to affected jobs and fails open. A final `Check` job is the only one branch protection requires. It fails if any job fails, is cancelled, or is skipped without `changes` saying so.
- **Nightly first, stable by promotion.** T3 Code's [`release.yml`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.github/workflows/release.yml) has `stable`, `nightly` and `preview` channels. A cron runs twice an hour and publishes a nightly only when there are new commits and six hours have passed since the last one ([`check-nightly-release.cjs`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.github/scripts/check-nightly-release.cjs)). A manual stable release builds the commit of the latest nightly, "so stable only ever ships a build that nightly users have already run". A repository variable pauses nightlies. Gemini CLI promotes nightly to preview to stable weekly, with `dry_run` on by default ([`docs/releases.md`](https://github.com/google-gemini/gemini-cli/blob/8ba1fdb293b6647f5f66a0a2fe91cb590d16b6f6/docs/releases.md)).
- **Trusted publishing with provenance.** T3 Code publishes with `npm publish --provenance` from a protected environment, after downloading the tarball by artifact ID and checking its version. tRPC splits each release into a build job with no credentials and a publish job that installs only the release tool without install scripts ([`release.yml`](https://github.com/trpc/trpc/blob/c2ea990c35360a12a4349f9793c90f05f9eb97f2/.github/workflows/release.yml)).
- **Stage, then promote.** Effect publishes under a `staging` dist-tag; a second workflow moves `latest` once npm serves every package, with a kill switch and a dry-run input ([`npm-promote.yml`](https://github.com/Effect-TS/effect/blob/ce3637c227bab9a7050a4c6f9be189008f7f006a/.github/workflows/npm-promote.yml)).
- **Versioning.** Effect, Astro, vercel/ai, shadcn and workers-sdk use Changesets. tRPC derives versions from Conventional Commits. vercel/ai enforces `patch` changesets unless a label allows more ([`verify-changesets.yml`](https://github.com/vercel/ai/blob/768cd3ac4d4940cfe989a32d48dd3701d2ab835e/.github/workflows/verify-changesets.yml)).
- **Per-PR previews.** Astro and Effect publish with `pkg-pr-new`; Effect gates fork PRs behind an approval environment. shadcn publishes a snapshot when a PR gets a `release: beta` label ([`RELEASING.md`](https://github.com/shadcn-ui/ui/blob/e4734c7c1a09272e5fad0713cee2b35979eedad4/RELEASING.md)).
- **Workflow hygiene.** T3 Code, Effect and Astro pin actions to commit SHAs. Effect and Astro set `permissions: {}` at workflow level and grant per job. Astro runs [`zizmor`](https://github.com/withastro/astro/blob/f11a768bf790aff1ea099b579b4321631e7827dd/.github/workflows/zizmor.yml). T3 Code tests its workflow credentials with `node --test` ([`workflow-credentials.test.cjs`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.github/scripts/workflow-credentials.test.cjs)): no install or build job may hold write tokens.

Best: T3 Code for channels and the aggregate check, tRPC for the credential split.

## PR hygiene

- **Size labels.** T3 Code's [`pr-size.yml`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.github/workflows/pr-size.yml) labels `size:XS` to `size:XXL` (limits 10, 30, 100, 500, 1,000). It counts effective lines: whitespace is ignored and test files are excluded unless the PR is test-only. It never fails. Gemini CLI's [labeler](https://github.com/google-gemini/gemini-cli/blob/8ba1fdb293b6647f5f66a0a2fe91cb590d16b6f6/.github/workflows/pr-size-labeler.yml) counts raw lines and also never fails.
- **Vouching.** T3 Code keeps a trust list in [`.github/VOUCHED.td`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.github/VOUCHED.td). [`pr-vouch.yml`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.github/workflows/pr-vouch.yml) uses the `mitchellh/vouch` action to label each PR trusted, unvouched or denounced, and [`issue-vouch.yml`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.github/workflows/issue-vouch.yml) closes issues from denounced accounts. A second list, [`TRIAGE_EXEMPTIONS.td`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.github/TRIAGE_EXEMPTIONS.td), exempts accounts from triage. workers-sdk uses the same action to close PRs from unvouched authors ([`vouch.yml`](https://github.com/cloudflare/workers-sdk/blob/4e2992a00ebaf2e3eff394de3449de7e79c9df37/.github/workflows/vouch.yml)).
- **Limits with a dry-run rollout.** T3 Code's [`pr-limits.yml`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.github/workflows/pr-limits.yml) enforces three open PRs per person, a 7-day rebase window and a 72-hour `triage:closing` window. It only logs until a repository variable turns it on.
- **Safe privileged workflows.** T3 Code's `pull_request_target` jobs load scripts from the default branch and never run PR code. gstack, a large agent kit (MIT, Garry Tan), goes further: outside diffs are read as text, never checked out or built, and the fix is rewritten on main with a `Co-authored-by` trailer ([`CONTRIBUTING.md`](https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/CONTRIBUTING.md)).
- **Labels as code.** T3 Code's [`issue-labels.yml`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.github/workflows/issue-labels.yml) syncs managed labels from a list in the workflow.
- **Titles and merging.** tRPC's [`semantic-pr.yml`](https://github.com/trpc/trpc/blob/c2ea990c35360a12a4349f9793c90f05f9eb97f2/.github/workflows/semantic-pr.yml) validates Conventional Commit titles and derives allowed scopes from package names. tRPC and shadcn squash-merge through Kodiak.
- **Templates that ask for proof.** T3 Code's [template](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.github/pull_request_template.md) has Problem, Change, Scope and Verification; "Tests pass" alone is not accepted, and the body ends with the model and harness used. tRPC adds an "AI model" section. workers-sdk validates the body in CI.
- **Review bots configured in the repo.** T3 Code has three check-run agents, such as [`test-signal.md`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.macroscope/check-run-agents/test-signal.md). Each pins a file scope, a budget per run and per PR, and a neutral conclusion. Another rule sends any PR that adds a lint or type suppression to a human.
- **Scope.** T3 Code's [`CONTRIBUTING.md`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/CONTRIBUTING.md#L69-L77) takes bug fixes from anyone and lets vouched contributors keep up to three small feature PRs open; one problem per PR.

Best: T3 Code.

## Test folder layout and runner config

No two projects share a layout. Four patterns appear.

- **Kind folders inside `test/`.** Astro uses `test/units/`, `test/*.test.ts` for integration, `test/types/` and `e2e/`, each with its own script ([`reference/unit-testing.md`](https://github.com/withastro/astro/blob/f11a768bf790aff1ea099b579b4321631e7827dd/reference/unit-testing.md)). Effect uses `test/` and `typetest/` beside `src/`.
- **Colocated files, kind in the suffix.** T3 Code uses `*.test.ts`, `*.logic.test.ts`, `*.browser.test.tsx` and `*.integration.test.ts`, with real-app scenarios in `scripts/scenarios/*.e2e.ts`. vercel/ai colocates `*.test.ts` and `*.test-d.ts`.
- **A tests package.** tRPC keeps most integration tests in `packages/tests/server`. Gemini CLI has `packages/test-utils` and a root `integration-tests/` folder.
- **Source-level `__tests__`.** Wrangler uses `src/__tests__` with helpers, plus `e2e/`.

Large application repos keep a shared page-model library beside their browser specs: 134 files in [Rocket.Chat](https://github.com/RocketChat/Rocket.Chat/tree/704b6bbb90ede761db95da99cb2fd56a918dc24d/apps/meteor/tests/e2e) (MIT outside `ee/`) and 144 in [Mattermost](https://github.com/mattermost/mattermost/tree/54d229fba8c6f4d4688bc9102ad3f8b5aeb15740/e2e-tests/playwright) (AGPL, learn only).

Runner rules worth copying come from T3 Code's [`15_testing.md`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/docs/internals/15_testing.md): no retries, no sleeps or polling, no wall-clock assertions, a tracking issue on every skip, and a lint rule for each. A fix needs proof in the PR, but a permanent test only when it catches a realistic regression. `scenarios:prove` exits 0 only when a scenario fails on the base branch and passes on the head. Test setup files strip inherited `ANTHROPIC_*`, `CLAUDE_*` and `GIT_DIR` variables so an agent's shell cannot leak into tests. tRPC bans test hooks and sets up with `using`, so each helper returns a disposable ([`.oxlintrc.json`](https://github.com/trpc/trpc/blob/c2ea990c35360a12a4349f9793c90f05f9eb97f2/.oxlintrc.json)). gstack holds test code to a committed typecheck baseline that may only shrink.

Best: Astro for layout, T3 Code for test discipline.

## Lint, format and type-check config

| Project | Lint | Format | Unused code | Notable type settings |
| --- | --- | --- | --- | --- |
| T3 Code | oxlint through Vite+ (not type-aware), 36-rule custom plugin, `@shadcn/lint` | Vite+ | knip (CI runs a cached normal check only) | `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `erasableSyntaxOnly`, ~85 Effect diagnostics |
| Effect | oxlint, custom plugin | dprint | `noUnusedLocals`, madge | `strict`, `erasableSyntaxOnly`, `types: []` |
| Astro | Biome, ESLint for type-aware rules | Biome, Prettier | knip, normal and production, publint | `strict`, `erasableSyntaxOnly` |
| tRPC | oxlint, type-aware | oxfmt | ts-prune | not read |
| vercel/ai | oxlint through ultracite | oxfmt | konsistent, publint | not read |
| shadcn | ESLint | Prettier | none seen | not read |
| workers-sdk | oxlint, type-aware, `--deny-warnings` | oxfmt | dependency validators | `noUncheckedIndexedAccess` |
| Gemini CLI | ESLint, `--max-warnings 0` | Prettier | none seen | not read |

Five of eight have moved to oxlint. Custom lint plugins encode review comments: T3 Code's has 36 rules, 32 with a test beside the rule, including `require-suppression-reason` and `no-low-value-comments` ([`oxlint-plugin-t3code`](https://github.com/pingdotgg/t3code/tree/80526ebf1c3539bb0d8fc80a23be769b01622aef/oxlint-plugin-t3code/rules)). T3 Code's [`vite.config.ts`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/vite.config.ts#L245-L253) makes unused disable directives an error but leaves the `correctness`, `suspicious` and `perf` categories at `warn` with no deny flag, so those warnings never fail CI. [`tsconfig.effect.json`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/tsconfig.effect.json) runs about 85 Effect language-service checks as errors through `@effect/tsgo`. T3 Code's [`knip.jsonc`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/knip.jsonc) turns off the unused-types rules for the whole repo, because exported types are contracts; it defines `knip:production` but CI does not run it.

`erasableSyntaxOnly` ([T3 Code `tsconfig.base.json`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/tsconfig.base.json), Effect, Astro) bans `enum`, namespaces with runtime code and parameter properties at compile time. That last ban rules out the constructor style in Playwright's own page-object examples (`constructor(private readonly page: Page)`). Page models must declare each field and assign it in the constructor body ([Playwright TypeScript guide](https://github.com/microsoft/playwright/blob/2cfa0bc6777a4b385a39d02c398738c850f03602/docs/src/test-typescript-js.md)).

On documentation, Effect checks JSDoc on public API only and runs the examples as tests (`pnpm jsdocs --check`, `pnpm doctest`). T3 Code defaults to no comment and lints low-value ones. Astro's test: a comment must say what the code cannot.

Best: T3 Code for strictness, Effect for documented public API.

## Contribution guides and docs sites

- T3 Code splits `docs/` into `internals` (numbered, decisions and traps only), `operations` (runbooks) and `user`. Its rule: "Anything that can drift will drift", so docs must not list fields, constants or control flow. Its CodeRabbit config maps each internal doc to the code it covers.
- vercel/ai has a `contributing/` folder with one file per topic.
- workers-sdk separates `CONTRIBUTING.md`, `STYLEGUIDE.md` and [`REVIEW.md`](https://github.com/cloudflare/workers-sdk/blob/4e2992a00ebaf2e3eff394de3449de7e79c9df37/REVIEW.md), which is written for reviewers and includes semver classification rules.
- tRPC typechecks the code blocks in its docs and generates package skills from docs frontmatter.

Best: T3 Code for internal docs, workers-sdk for a separate review guide.

## Dependencies and warning-free CI

atelier's proposed version policy is "LTS safe": LTS runtimes only, the latest stable packages, no pre-releases, and a 3-day `minimumReleaseAge`. Patch and minor updates auto-merge on green CI, and CI fails on any dependency warning.

**How versions stay current**

- **A cooldown, set in two places.** Astro sets `minimumReleaseAge: "3 days"` in [`renovate.json5`](https://github.com/withastro/astro/blob/f11a768bf790aff1ea099b579b4321631e7827dd/.github/renovate.json5) and `4320` minutes in [`pnpm-workspace.yaml`](https://github.com/withastro/astro/blob/f11a768bf790aff1ea099b579b4321631e7827dd/pnpm-workspace.yaml), so the bot and the installer agree. vercel/ai uses 3 days in both. tRPC uses 7 days in [both](https://github.com/trpc/trpc/blob/c2ea990c35360a12a4349f9793c90f05f9eb97f2/pnpm-workspace.yaml#L28-L33) with `minimumReleaseAgeStrict: false`, so an explicitly pinned urgent fix still installs. workers-sdk uses 1 day, Gemini CLI 14, shadcn none.
- **No bot at all.** T3 Code and Effect have no Renovate or Dependabot config. T3 Code sets no `minimumReleaseAge` but lists 77 versions under `minimumReleaseAgeExclude`, so it relies on pnpm's default of 1,440 minutes ([pnpm docs](https://pnpm.io/settings/dependency-resolution)). It pins an exact `engines.node` (`26.13.1`), an exact `packageManager`, and a catalog of 73 entries, all but four exact. CI reads the Node version from `package.json`.
- **Grouping.** Astro, tRPC, vercel/ai, shadcn and Gemini CLI group minor and patch updates into weekly or monthly PRs. Astro also dedupes after each update (`pnpmDedupe`) and pins action digests through a Renovate preset.
- **Auto-merge is rare.** Only tRPC does it: its [Renovate config](https://github.com/trpc/trpc/blob/c2ea990c35360a12a4349f9793c90f05f9eb97f2/.github/renovate.json) auto-merges minor and patch dev dependencies, and its merge bot is set to merge minor and patch bot PRs ([`.kodiak.toml`](https://github.com/trpc/trpc/blob/c2ea990c35360a12a4349f9793c90f05f9eb97f2/.kodiak.toml)). Security updates skip the cooldown. Each hold has a `description` naming the blocking issue, and Node and pnpm are bumped by hand.
- **Runtimes and pre-releases.** T3 Code pins Node 26, tRPC requires `^24`, vercel/ai accepts 22, 24 or 26, Astro `>=22.23.4`, and Gemini CLI still accepts `>=20`, a line past end of life. T3 Code carries a pre-release fork of `react-native-screens`, with a comment on its peer override.
- **Exact pins for published packages.** workers-sdk fails its check if a catalog entry, or a dependency of a published package, is a range ([`validate-pinned-dependencies.ts`](https://github.com/cloudflare/workers-sdk/blob/4e2992a00ebaf2e3eff394de3449de7e79c9df37/tools/deployments/validate-pinned-dependencies.ts)).

**Which warnings fail**

- **Peers.** T3 Code sets `strictPeerDependencies: true`, so a bad pin "is caught when the lockfile changes instead of scrolling past as a warning". Every exception has a comment. tRPC sets it to `false`.
- **Supply chain.** Astro sets [`trustPolicy: 'no-downgrade'`](https://github.com/withastro/astro/blob/f11a768bf790aff1ea099b579b4321631e7827dd/pnpm-workspace.yaml#L69). T3 Code denies dependency-shipped agent skills with `permissions: { <pkg>: { skills: false } }` ([`pnpm-workspace.yaml`](https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/pnpm-workspace.yaml#L346-L356)), so pnpm 12 cannot link them into `.claude/skills`. Effect sets `verifyDepsBeforeRun: error`. Six of eight list each dependency allowed to run a build script under `allowBuilds`.
- **Lint.** workers-sdk denies warnings and Gemini CLI allows zero; T3 Code leaves three categories at `warn`.
- **Workflows.** Gemini CLI's lint job runs actionlint, shellcheck, yamllint and an action-pinning linter ([`ci.yml`](https://github.com/google-gemini/gemini-cli/blob/8ba1fdb293b6647f5f66a0a2fe91cb590d16b6f6/.github/workflows/ci.yml)). Astro runs zizmor. workers-sdk fails on third-party actions not pinned to a full SHA, but its [validator](https://github.com/cloudflare/workers-sdk/blob/4e2992a00ebaf2e3eff394de3449de7e79c9df37/tools/github-workflow-helpers/validate-action-pinning.ts#L24) skips every `actions/*` action. zizmor's default policy pins all actions.

In the seven repos whose workflows we searched, none runs `pnpm audit`, a dedupe check, or a warning-annotation check. T3 Code handles an advisory with an override and a comment that names it. tRPC sets `nodeOptions: --no-warnings`.

**Is the zero-warning rule practical?** Yes. pnpm makes most of it native ([audit](https://pnpm.io/cli/audit), [settings](https://pnpm.io/settings)):

| Warning | Fatal natively? | How |
| --- | --- | --- |
| Unmet peers | Yes | `strictPeerDependencies: true`, reasoned `peerDependencyRules` |
| Engine mismatch | Yes | `engineStrict: true` (default `false`; none of the eight sets it) |
| Unreviewed build scripts | Yes | `strictDepBuilds: true` (the default) plus `allowBuilds` |
| Provenance downgrade | Yes | `trustPolicy: 'no-downgrade'` |
| Deprecated packages | Separate command | `pnpm audit deprecations` exits 1 on any deprecated package. Added in [pnpm 12.24.0](https://github.com/pnpm/pnpm/tree/2e2b00bcd6c175f4d16cc0106726dc3e2d3343ec); T3 Code's pinned 12.14.0 predates it. `pnpm install` has no fatal flag; `allowedDeprecatedVersions` only mutes. |
| Advisories | Yes | `pnpm audit --audit-level=info`. The default level, `low`, lets `info` pass. |
| Duplicates | Yes | `pnpm dedupe --check` |
| Unused overrides | No | `overrides.unused` accepts only `warn` or `ignore`; scan install output. |
| Warning annotations | No | A final job that queries the API (below) |

The annotation gate needs care. Listing the check runs of a commit races with other workflows on the same commit. Instead, the final aggregate job lists the jobs of its own run (`GET /repos/{owner}/{repo}/actions/runs/{run_id}/jobs`), reads each job's annotations (a job's `id` is its check run ID), and fails on any `warning`. It needs `actions: read` and `checks: read`, and each workflow needs its own gate. It cannot see log warnings that have no annotation, or the `post:` steps of the gate job itself, so keep third-party actions out of that job ([workflow jobs API](https://docs.github.com/en/rest/actions/workflow-jobs), [checks API](https://docs.github.com/en/rest/checks/runs)).

An audit that fails on any advisory will fail unrelated PRs on the day an advisory is published. Run it on lockfile changes and on a daily schedule that opens an issue.

## Compared with atelier's proposed conventions

| atelier's proposed rule | What the big projects do | Verdict |
| --- | --- | --- |
| No `enum` | T3 Code, Effect and Astro set `erasableSyntaxOnly` | **Change** enforcement to the compiler flag. It also bans parameter properties, so page models cannot use Playwright's documented constructor style. |
| No `#private` fields | No rule either way in the configs read | **Keep** as a house rule. |
| No default exports, no export lists | Gemini CLI warns on default exports. T3 Code uses subpath exports and no barrel. | **Keep.** Add "no barrel" for internal packages. |
| JSDoc on every declaration in `src/`, private too | Effect: public API only, checked, with doctests. T3 Code and Astro: comment only what code cannot show. | **Change.** Check JSDoc on exported API; for internals, comment only the reason. |
| No `any`, no unsafe casts | workers-sdk and Gemini CLI error on `any`; Gemini CLI applies cast rules to product code only. | **Keep.** Relax cast rules in tests. |
| Prettier | Two of eight use Prettier alone; four use oxfmt or Vite+. | **Keep** for now. One command and a staged-file hook matter more than the tool. |
| knip with zero unused | Astro runs normal and production mode in CI. T3 Code runs only normal mode in CI. | **Keep.** **Add** the production run to CI. |
| No circular imports | Effect runs madge; vercel/ai uses `import/no-cycle`. | **Keep.** |
| CLI `parse` → `preflight` → `run` → `print` | shadcn has a preflight per command, but it logs and can exit. | **Keep.** Stricter than any project read. |
| `--json` and `--dry-run` everywhere; `--x`, `--x-file`, `--x-stdin` | shadcn has `--dry-run` on one command. T3 Code and Gemini CLI default risky workflows to dry-run. | **Keep.** **Add** dry-run as default for destructive automation. |
| Child process, API and mounted commands | Wrangler's entry is CLI and library. T3 Code guards scripts with `import.meta.main`. | **Keep.** **Add** the guard. |
| Tests never touch real config; temp folders cleaned in `finally` | T3 Code uses scoped temp folders and strips agent variables. tRPC lints `using` instead of hooks. | **Keep.** **Change** the mechanism to `using` where possible. |
| Tests fail if a guard is deleted | tRPC requires a `Regression check:` line. T3 Code proves base-fails, head-passes. | **Keep.** **Add** the template line. |
| Docs and skills tested offline | Astro validates eval manifests offline. tRPC typechecks doc code. | **Keep.** **Add** an opt-in live-model eval lane. |
| gitleaks | Not found in any project; workers-sdk has a GitGuardian config. | **Keep.** We are stricter. |
| Pack check refusing credential files | tRPC and vercel/ai test packed tarballs as a consumer; none checks for credential files. | **Keep.** **Add** a consumer install check. |
| Same gates locally and in CI | Gemini CLI has `preflight`. T3 Code's `check:changed` reuses CI's file mapping. | **Keep.** **Add** a changed-only mode. |
| `src/`, `test/src`, `test/unit`, `test/integration`, `test/functional`, `test/e2e`; one lane per kind | Astro is closest. Others colocate with a kind suffix. | **Keep.** **Add** one aggregate required check. |
| "LTS safe": LTS runtimes, latest stable, no pre-releases, 3-day `minimumReleaseAge` | Astro and vercel/ai use 3 days; tRPC 7, Gemini CLI 14, workers-sdk and T3 Code 1. Gemini CLI allows Node 20; T3 Code ships a pre-release fork. | **Settled.** Stricter than every project read. Set the age in `pnpm-workspace.yaml` too, and read "latest" as "latest past the cooldown". |
| Patch and minor auto-merge on green CI | Only tRPC, and for dev dependencies only. Five others open bot PRs for review; T3 Code and Effect have no bot. | **Settled**, and looser than every project read. Safe only if the green check is the aggregate check, the cooldown holds, security updates (which skip it) are not auto-merged, and majors stay manual. |
| Node, pnpm, TypeScript current; actions SHA-pinned | T3 Code pins exact Node and pnpm and reads them in CI. workers-sdk and Gemini CLI lint pinning. | **Keep.** **Add** one Node version source and a pinning check that covers `actions/*`. |
| Install fails on peer, engine and deprecation warnings | T3 Code has strict peers; nobody sets `engineStrict`. | **Keep.** All native now except unused overrides. |
| `--max-warnings=0`; no suppression without a ticket | workers-sdk and Gemini CLI deny lint warnings. T3 Code requires a reason per suppression. | **Keep.** |
| `pnpm audit` fails on any advisory; dedupe check | Not run anywhere. Astro dedupes through Renovate. | **Keep**, with `--audit-level=info`. **Add** a scheduled run. |
| actionlint and zizmor; fail on warning annotations | Gemini CLI runs actionlint; Astro runs zizmor. Nobody gates on annotations. | **Keep.** Scope the gate to the current run. |
| Squash-merge, Conventional Commit titles | tRPC and shadcn squash; tRPC validates titles. | **Keep.** |
| Size labels where XL fails | T3 Code and Gemini CLI label but never fail. | **Keep** the failure. **Change** to effective lines plus an override label. |
| Ticket id in branch names | No project does this. | **Keep** for the team; not for outside contributors. |
| A different model reviews each PR | T3 Code and tRPC record the model in the PR body; T3 Code pins reviewer budgets in the repo. | **Keep.** **Add** a "model and harness" field. |

## Recommendations for atelier

**Reuse (with credit, MIT):**

- T3 Code's `pr-size.yml`, plus a final step that fails on the top labels unless an override label is set.
- T3 Code's `agent-context-budget.yml`, the label sync in `issue-labels.yml`, and the `skills: false` permissions block.
- tRPC's `semantic-pr.yml`, with scopes derived from package names.
- The one-line `CLAUDE.md` (`@AGENTS.md`). The `.claude/skills` symlink to `.agents/skills` fits repo-internal development skills only, not the installed kit, which is rendered as two generated per-host trees (see [agent-kit-formats-and-guardrails.md](agent-kit-formats-and-guardrails.md)).
- The `mitchellh/vouch` action (MIT), as in T3 Code's `pr-vouch.yml`.

**Adapt:**

- T3 Code's aggregate `Check` job and fail-open `changes` job, with the annotation gate as the last step.
- The release shape: a gapped nightly, stable by promoting the latest nightly commit, a pause variable, provenance, and tRPC's credential-free build job.
- T3 Code's `workflow-credentials.test.cjs`, its test rules as lint rules, its environment-scrubbing setup files and its PR template.
- vercel/ai's guidelines and verifiers as the home for atelier's proposed conventions.
- For `AGENTS.md`: T3 Code's hazards section and area-to-doc table, and Effect's validation table.
- Astro's offline manifest validator, applied to `claude plugin eval` case directories at the plugin root (atelier's one eval format; Astro's per-skill `evals.json` is a case-design pattern, not a schema to adopt), and workers-sdk's `REVIEW.md` for the reviewing model.
- Astro's Renovate and pnpm settings (3 days in both files, one non-major group, pinned digests, dedupe, `trustPolicy`), plus tRPC's `minimumReleaseAgeStrict: false` and a reason on every hold.
- workers-sdk's pinned-dependency validator. Not its action-pinning validator as is: it skips `actions/*`.

**Learn from:** gstack's typecheck ratchet for test code and its rewrite-don't-merge rule for outside PRs.

**Write ourselves:**

- A context budget for a skills repo: a test that measures `AGENTS.md` and all skill descriptions, a committed JSON file, and the workflow above.
- The pack check: pack, refuse credential files, install the tarball as a consumer.
- CLI contract tests: `parse` is pure and returns every refusal, `preflight` writes nothing when it refuses, every command accepts `--json` and `--dry-run`.
- A JSDoc checker scoped to exported API, and a `check:changed` command.
- One dependency gate: `engineStrict`, `pnpm audit deprecations`, `pnpm audit --audit-level=info`, `pnpm dedupe --check`, and an install-output scan for unused overrides. None of the projects runs all of these.
- The run-scoped warning-annotation gate.

## Sources

Repositories at the commits read:

- https://github.com/pingdotgg/t3code/tree/80526ebf1c3539bb0d8fc80a23be769b01622aef
- https://github.com/Effect-TS/effect/tree/ce3637c227bab9a7050a4c6f9be189008f7f006a
- https://github.com/withastro/astro/tree/f11a768bf790aff1ea099b579b4321631e7827dd
- https://github.com/trpc/trpc/tree/c2ea990c35360a12a4349f9793c90f05f9eb97f2
- https://github.com/vercel/ai/tree/768cd3ac4d4940cfe989a32d48dd3701d2ab835e
- https://github.com/shadcn-ui/ui/tree/e4734c7c1a09272e5fad0713cee2b35979eedad4
- https://github.com/cloudflare/workers-sdk/tree/4e2992a00ebaf2e3eff394de3449de7e79c9df37
- https://github.com/google-gemini/gemini-cli/tree/8ba1fdb293b6647f5f66a0a2fe91cb590d16b6f6

Files read in each, relative to the links above:

- **t3code:** `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `package.json`, `pnpm-workspace.yaml`, `.pnpmfile.cjs`, `tsconfig.base.json`, `tsconfig.effect.json`, `vite.config.ts`, `knip.jsonc`, `.coderabbit.config.ts`, `.github/workflows/{ci,pr-size,pr-vouch,issue-vouch,pr-limits,issue-labels,agent-context-budget}.yml` and 13 more, `release.yml` (1,600 of 1,631 lines), `.github/{VOUCHED.td,TRIAGE_EXEMPTIONS.td,pull_request_template.md}`, `.github/scripts/{workflow-credentials.test,test-delta}.cjs`, `.github/scripts/{ci-changes,check-nightly-release,pr-limits}.cjs` (partly), `docs/internals/{15_testing,17_scripts}.md`, `docs/operations/03_release.md`, `evals/README.md`, `scripts/{check-changed,knip-check}.ts`, `skills/t3-workflows/SKILL.md`, `.agents/skills/*/SKILL.md`, `.macroscope/**/*.md`, `apps/server/src/provider/{agentContextBudget.json,AgentContextBudget.test.ts}`, `packages/{contracts,shared}/package.json`, `packages/shared/src/testing/*.ts`, two of the 36 lint rules in full (others by name).
- **effect:** `.agents/AGENTS.md`, `.agents/skills/{pull-requests,jsdocs}/SKILL.md`, `scripts/{setup-agents,circular}.mjs`, `package.json`, `.oxlintrc.json`, `dprint.json`, `jsdocs.config.json`, `tsconfig.base.json`, `vitest.config.ts`, `.changeset/config.json`, `pnpm-workspace.yaml`, `.github/workflows/{check,release,npm-promote,snapshot,release-queue}.yml`.
- **astro:** `AGENTS.md`, `.github/renovate.json5`, `pnpm-workspace.yaml`, `reference/unit-testing.md`, `.agents/evals/README.md`, `vitest.skills.config.ts`, `package.json`, `eslint.config.js`, `knip.js`, `configs/tsconfig.base.json`, `.changeset/config.json`, `.github/workflows/{ci,check-merge,preview-release,zizmor,diff-dependencies}.yml`, `.github/PULL_REQUEST_TEMPLATE.md`.
- **trpc:** `AGENTS.md`, `package.json`, `.github/renovate.json`, `pnpm-workspace.yaml`, `.oxlintrc.json`, `.oxfmtrc.json`, `.kodiak.toml`, `.github/workflows/{main,release,semantic-pr,agent-callout}.yml`, `.github/PULL_REQUEST_TEMPLATE.md`, `scripts/verify-packed.ts`.
- **vercel/ai:** `AGENTS.md`, `.github/dependabot.yml`, `pnpm-workspace.yaml`, `.npmrc`, `.agents/guidelines/{guidelines-and-verifiers,_TEMPLATE}.md`, `package.json`, `.oxlintrc.json`, `.github/konsistent.json`, `.github/workflows/{ci,verify-changesets,tarballs}.yml`, `.github/pull_request_template.md`, `contributing/{releases,testing}.md`.
- **shadcn-ui/ui:** `RELEASING.md`, `.github/dependabot.yml`, `package.json`, `.kodiak.toml`, `.commitlintrc.json`, `packages/shadcn/src/{index.ts,commands/add.ts,preflights/preflight-add.ts}`.
- **workers-sdk:** `AGENTS.md`, `CLAUDE.md`, `REVIEW.md`, `package.json`, `packages/wrangler/{AGENTS.md,package.json}`, `pnpm-workspace.yaml`, `.github/dependabot.yml`, `tools/deployments/{validate-pinned-dependencies,validate-pr-description}.ts`, `tools/github-workflow-helpers/validate-action-pinning.ts`, `.github/workflows/vouch.yml`, `.github/pull_request_template.md`, `.gitguardian.yml`.
- **gemini-cli:** `GEMINI.md`, `package.json`, `packages/cli/package.json`, `eslint.config.js`, `docs/releases.md`, `.github/dependabot.yml`, `.github/workflows/{ci,pr-size-labeler,pr-rate-limiter,release-nightly,release-promote}.yml`.

Also cited, at the commits linked above: gstack `CONTRIBUTING.md`, yargs `docs/release-policy.md`, Playwright's TypeScript guide, and the Rocket.Chat and Mattermost end-to-end model folders.

Vendor documentation: [pnpm settings](https://pnpm.io/settings), [dependency resolution](https://pnpm.io/settings/dependency-resolution), [pnpm audit](https://pnpm.io/cli/audit), [pnpm v12.24.0, tagged commit](https://github.com/pnpm/pnpm/tree/2e2b00bcd6c175f4d16cc0106726dc3e2d3343ec), [workflow jobs API](https://docs.github.com/en/rest/actions/workflow-jobs), [checks API](https://docs.github.com/en/rest/checks/runs).
