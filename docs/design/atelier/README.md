# atelier: design

Status: draft, waiting for the owner's approval. No build work starts until this is approved.

atelier is the agent kit for the corado-mx repositories. It gives Claude Code and Google Antigravity the same skills, subagents, hooks, commands and MCP server configs. It installs into each project, never into a user's global folders. It also defines the conventions every corado-mx repo follows, and ships the shared configs and checks that enforce them.

This design builds on the research in [`docs/research/skill-collections/`](../../research/skill-collections/README.md). Links into that folder name the file that backs each choice.

## Goals and limits

Goals:

1. One command puts the whole kit into a repository for both hosts: `npx @corado-mx/atelier install`.
2. Rules that a machine can check are enforced by lint, CI or a hook. Skills explain them; they are not the only guard.
3. Every skill proves its worth with an eval before it ships, and a skill that does not beat a plain prompt is cut.
4. Shared rules live once, in atelier. Each repo's `AGENTS.md` describes only that repo.
5. Copied work is credited, pinned to its source commit, and only taken where the license allows.
6. Zero dependency errors, issues or warnings, on the latest safe versions (LTS runtimes, latest stable packages), in every repo from its first commit. CI fails on a warning; it never just prints one.

Out of scope for now: skills for apps that do not exist yet, a public marketplace listing, a hosted docs site, and output styles (Antigravity has no equivalent; see [agent kit formats](../../research/skill-collections/agent-kit-formats-and-guardrails.md)).

## What the kit contains

| Part | Claude Code | Antigravity | Notes |
|---|---|---|---|
| Skills | `skills/<name>/SKILL.md` | `skills/<name>/SKILL.md` | Same files. Both hosts read `name`, `description` and `disable-model-invocation`; other keys are host-specific. |
| Subagents | `agents/<name>.md` | `agents/<name>.md` | Written once, generated per host: a `tools:` entry the host cannot resolve stops a Claude Code subagent from launching and can hang an Antigravity one. Claude Code agents can only pick Claude models, and Antigravity agents only Gemini tiers. |
| Hooks | `PreToolUse`, `PostToolUse`, `Stop` | `PreToolUse`, `PostToolUse`, `Stop` | One Node guard script, bundled with no dependencies (Claude Code does not install dependencies for a plugin folder), two registrations. Antigravity tool names are `run_command`, `write_file`, `edit_file`. An Antigravity `PostToolUse` hook cannot send feedback to the model, so feedback there goes through `Stop`. |
| Commands | `commands/<name>.md` | none: every skill is already `/<skill-name>` | Commands stay thin wrappers around skills, so nothing is lost on Antigravity. |
| MCP configs | `.mcp.json` | `mcp_config.json` | Templates with no secrets and pinned versions. |
| Always-on rules | not possible from a plugin; a `SessionStart` hook injects the kit's short rule card | `rules/atelier.md` (`trigger: always_on`) | Kept under 2 KB. It carries the few rules that measured best when always loaded, such as a five-bullet test-writing memo and a four-sentence failure policy from e2e-skills. In its measurements the memo raised failure-path fault detection sharply against no instruction file, and the failure policy passed its gate in the instruction file but not inside a skill file. Delegation briefs repeat it. |
| CLI | `@corado-mx/atelier` on npm | same | Installs, checks, scaffolds, evaluates and updates the kit. |
| Shared configs | `@corado-mx/eslint-config`, `@corado-mx/tsconfig`, `@corado-mx/dependency-cruiser-config`, knip and Prettier presets | same | Published from this repo, used by every corado-mx package. |

## The skills

Each skill is labeled **reuse** (taken nearly as-is, with credit), **adapt** (structure or ideas taken, rewritten for our stack) or **write** (no good source). **Install** means we point at the vendor's own skill and do not copy it, so it stays in step with the tool's version.

### First wave

These ship with the first release. They cover how we plan, write, review, test and release, whatever the stack.

| Skill | Label | Based on | Why |
|---|---|---|---|
| `using-atelier` | adapt | pstack's hub skill | One entry point that routes to the right skill, and explains install, `doctor` and `sync`. Keeps every other skill small. |
| `model-routing` | adapt | the existing skill; pstack's per-role file; superpowers and tstack dispatch rules | Split the rules (in the skill) from the role table (a per-project `atelier.roles.json`). Always name the model when dispatching. If the required model is missing, report it; never substitute. |
| `repo-conventions` | write | large TypeScript projects research | Folder layout, `AGENTS.md` layering, branch names, Conventional Commit titles, squash merges, PR size. No collection covers this combination. |
| `coding-guidelines` | write | programming research (lint rule mapping) | The TypeScript, CLI, testing and security rules below. Backed by the shared configs. |
| `pr-review` | adapt | official `code-review` command (Apache-2.0), gstack's blocker gate (MIT), mattpocock's two-axis review (MIT) | Fresh-context reviewers split by concern, panel sized to the diff, every blocking finding needs `path:line`, a quote and a reachable trigger, then a verification pass. Prints by default and posts to GitHub only when asked. |
| `leaving-pr-comments` | reuse | tstack (MIT) | Posting rules: one comment per issue, name the reviewing model, confirm GitHub returned a URL. |
| `testing-strategy` | write, with reused references | Remy349 testing strategy (MIT), voidmatcha failure rules (Apache-2.0) | Our test kinds and folders, one fake per port kept honest by a shared contract suite, tag policy per pipeline stage. |
| `tdd` | reuse | mattpocock (MIT) | Short and strict: agree the test seams first, then red, green, refactor in vertical slices. |
| `linear-workflow` | write | Linear's MCP docs | Look up statuses and labels before setting them, search before creating, use blocking relations, write tickets for people who were not in the conversation. Nobody ships this. |
| `to-spec`, `to-tickets` | reuse | mattpocock (MIT) | Spec and vertical-slice tickets with blocking edges, adapted to write into Linear through `linear-workflow`. |
| `handoff` | adapt | mattpocock `handoff` and `AGENT-BRIEF.md` (MIT) | A brief written to a file, so it works across Claude Code and Antigravity, which share no subagent tool. |
| `release-train` | adapt | gstack `ship` and `land-and-deploy` (MIT) | Build once, promote the same image from nightly to stable. A merge or an HTTP 200 is never "deployed". Written rollback step. The model never starts a release on its own (`disable-model-invocation`). |
| `dependencies` | write | large TypeScript projects research; Dash0's "check the registry before writing a version" rule | Add and upgrade to the latest stable version (LTS for runtimes, no pre-releases, at least 3 days old), read Renovate PRs, and fix a warning at its cause instead of silencing it. |
| `author-kit-item` | write | anthropics `skill-creator` (used as a tool, not copied) | Scaffold with `atelier new`, write the eval first, then run `doctor` and `eval`. |

### Later waves

Planned now so the structure fits them. Each is ticketed only when its build step starts.

| Step | Skills | Mostly |
|---|---|---|
| Server | `infra-ops` hub, `opentofu` (adapt antonbabenko), `ansible-change`, `caddy-route`, `tailscale-policy`, `bws-secrets`, `restore-drill`, `vps-bootstrap` (write), `podman-quadlet`, `restic-backup` (reuse), `server-hardening` (adapt) | write: no collection covers a single-server stack ([infrastructure](../../research/skill-collections/infrastructure-and-operations.md)) |
| Skeleton: services | `hexagonal-architecture` (adapt citypaul), `composition-root`, `api-contract` (zod → OpenAPI → typed client → oasdiff), `drizzle-migrations` (add-only rules on top of the vendor skill), `python-tool-contract`, `new-package` (write) | write: the contract chain is uncovered ([programming](../../research/skill-collections/programming.md)) |
| Skeleton: UI | `penpot-workflow` (adapt), `penpot-tokens-sync` (Penpot export → Style Dictionary with `sd-transforms`, both stable → `:root` and `.dark` OKLCH variables mapped through Tailwind's `@theme inline`, with drift and WCAG contrast gates), `component-states`, `theme-check` (write), `frontend-design` (adapt Anthropic), accessibility reference (reuse masuP9 and 84EM) | write: nothing connects Penpot tokens to Tailwind and stories ([design](../../research/skill-collections/design-and-ui.md)) |
| Skeleton: tests | `playwright-models` (adapt, with our page and component model rules), `flaky-triage` (adapt voidmatcha), `contract-tests`, `integration-tests` (write) | adapt ([testing](../../research/skill-collections/testing-and-qa.md)) |
| Skeleton: release | `build-once-promote`, `breaking-change-gates`, `flags` (flagd and flag expiry), `rollback` (write), `otel-instrumentation` (reuse Dash0), `openfeature` (reuse) | write ([release](../../research/skill-collections/release-and-observability.md)) |
| Install from vendors | Storybook, shadcn/ui, Playwright (`playwright-cli`), Drizzle (its skill ships only in a release candidate today, so we wait for a stable release), Turborepo, Sentry | `atelier doctor` detects them and says how to install. We never copy them. |

Principle skills from pstack (MIT) and `codebase-design` from mattpocock (MIT) are candidates for reuse once evals show they help in our repos.

## Agents, hooks and commands

### Subagents

| Agent | When | Definition |
|---|---|---|
| `reviewer` | first wave | Read-only tools: read, search, Bash limited to read-only git commands by pattern (unrestricted Bash is not read-only), Linear through the read-only endpoint. Inputs: base and head commits, the ticket or spec, the standards, the writer's model, the author's report marked as unverified. Output: a verdict, then findings with id, severity (blocker, should, nit), `path:line`, quote, evidence and fix, then "declined to judge" and the reviewer's model. The rubric lives in `pr-review`; the agent stays thin. |
| `ui-reviewer`, `test-reviewer`, `infra-reviewer` | with their wave | Same shape, read-only, one concern each. They stay thin and earn their place by being a different model: two QA collections measured extra review agents and removed them when they added cost without catching more. `test-reviewer` uses stable smell ids, a verdict per finding (confirmed, false positive, needs context) and a check that each new test fails on the base revision (adapted from e2e-skills and petrkindlmann/qa-skills). |
| `ci-watcher`, `release-verifier` | skeleton | Watch checks until green or red; verify a deploy with release health and smoke checks. |

"A different model reviews" cannot be a model field in an agent file, because each host only offers its own models. The caller picks the reviewer from `atelier.roles.json` and runs it on the other host or through that host's CLI. `pr-review` records both models in the PR, and a CI check fails if they match.

### Hooks

All hooks run one Node script, `atelier-guard`, with a rule table per hook. Rules are tested by replaying a labeled set of commands, including harmless near-twins, as gstack does. Hooks are registered with `"onFailure": "block"` where the host supports it (Claude Code honours it for `PreToolUse` and `PostToolUse`, not for `Stop` or async hooks). Hook matchers for MCP tools use each host's full tool name (`mcp__plugin_<plugin>_<server>__<tool>` in Claude Code, `call_mcp_tool\|mcp_.*` in Antigravity). They stop accidents. They are not security boundaries: branch protection, CI secret scans and narrow credentials are the real controls, and the kit's docs say so.

| Hook | Event and matcher | Decision | First wave |
|---|---|---|---|
| Protect the default branch | `PreToolUse` on `Bash` (`run_command`) | deny a push to the default branch and any force push without `--force-with-lease` | yes |
| No secrets in commits | `PreToolUse` on `Bash`, `git commit` and `git push` | deny when gitleaks finds a secret in the working tree (not only the index) | yes |
| No printing secret values | `PreToolUse` on `Bash` and `Read` | deny `env`, `printenv`, reading `.env` or key files, secret-manager `get` commands. A net for mistakes; it cannot catch every form | yes |
| Account and identity | `PreToolUse` on `Bash`, `gh auth` | deny `gh auth switch`, `login`, `logout`, `token` | yes |
| Ticket id in branch names | `PreToolUse` on `Bash`, `git push` and `gh pr create` | deny when the branch does not start with a ticket id | yes |
| No silenced warnings | `PreToolUse` on `Edit\|Write` and `Bash` | deny adding `@ts-ignore`, `@ts-expect-error` or `eslint-disable` without a ticket id, and deny skipping git hooks, unfreezing the lockfile, or raising `--max-warnings` above 0 | yes |
| Safe versions only | `PreToolUse` on `Bash`, `pnpm add` | ask when the requested version is older than the latest stable, a pre-release, or newer than 3 days | yes |
| Lint and format after edits | `PostToolUse` on `Edit\|Write` in Claude Code; `Stop` in Antigravity | report only | yes |
| Local gates before stopping | `Stop` | block while typecheck, lint or unit tests fail in touched packages | yes |
| No edits to generated files and applied migrations | `PreToolUse` on `Edit\|Write` | deny | skeleton |
| No manual releases | `PreToolUse` on `Bash` | deny version tags, `gh release create`, re-tagging images to stable | skeleton |
| Infrastructure guard | `PreToolUse` on `Bash` for `tofu`, `ansible-playbook`, `podman`, `restic` | deny `tofu destroy`, a bare `tofu apply`, `-auto-approve`, flags injected through `TF_CLI_ARGS*` and piped approvals; ask for `tofu apply <saved plan>` (the saved plan is the approval), `force-unlock`, every real `ansible-playbook` run, Podman volume removal and prune, restic `forget`, `prune` and `unlock`. Tested against a labeled corpus of 86 commands from the research. Protected resources pair `prevent_destroy` with OpenTofu's `destroy = false`, because `prevent_destroy` vanishes when the block is deleted | server |

The guard engine is ours, kept small. We studied `nrzz/claude-code-guardrails` and `cc-safety-net` (both MIT). Neither installs per project for both hosts with a pinned version, so we borrow their rule ideas and test corpora with credit instead of depending on them. Every hook change gets a security review by Fable before merge.

### Commands

First wave: `/pr-review` (runs the skill), `/check` (runs the local gates), `/handoff`. Skeleton: `/ship`, `/land`, `/promote-stable`, `/rollback`, `/ui-review`, `/tokens-sync`. Server: `/infra-plan`, `/restore-drill`. On Antigravity the matching skills are invoked as `/<skill-name>`.

### MCP configs

First wave: Linear (a read-only entry for reviewers). Later: Penpot (the local endpoint or the keyless OAuth URL; a URL carrying `userToken` is never committed, and a static check refuses it), Sentry, Playwright (pinned to an exact version), shadcn. No MCP server for the secrets manager.

## Skill structure

```
skills/<name>/
  SKILL.md              entry point, under 200 lines and 20,000 bytes
  references/<topic>.md loaded only when needed, one topic per file
  scripts/<tool>.mjs    deterministic helpers, Node, no dependencies, --json output
  evals/<case>/prompt.md
  evals/<case>/graders/<check>.md
```

Rules:

1. **Frontmatter, checked in two tiers:** a portable tier (`name`, `description`, which every host reads) and a Claude Code tier validated with `claude plugin validate --json`. `name` matches the folder. `description` says what the skill does and when to use it, under 1,024 characters, in the third person. Keys that only one host reads (such as `allowed-tools` or per-skill `hooks`) are allowed, but the skill must stay safe on a host that ignores them.
2. **Thin and live:** the skill reads facts from the project (a `--json` command, the installed package's docs) instead of carrying long rule lists that drift.
3. **Programs decide, text explains:** where a skill needs a verdict (is the build green, is this release ready), a script prints one line with a stable code and the skill acts on it, as gstack's helpers do. Every skill ends with a check that can fail.
4. **References:** one small rule per file with why, a wrong example and a right example.
5. **Credit:** every copied file is listed in `NOTICE.md` with its source, commit and license, and keeps any license header.
6. **No secrets, no personal paths, no global paths.**
7. **Name actions, not tools:** a skill says "read the file" or "run the tests", never a host's tool name. A small per-host map covers the few places where names matter (hook matchers). This is how superpowers serves several hosts from one tree.
8. **Size limit has a reason:** Claude Code truncates long invoked skills after compaction, so the 20,000-byte cap is a hard check.

## How atelier installs

### Per project, both hosts

`npx @corado-mx/atelier install` writes into the current repository only:

| Path | What |
|---|---|
| `.claude/skills/atelier/` | the kit as a Claude Code plugin folder, with `.claude-plugin/plugin.json`. Claude Code loads it as `atelier@skills-dir` after the workspace trust prompt, with no marketplace step. |
| `.agents/plugins/atelier/` | the same kit as an Antigravity workspace plugin. The CLI renders a separate tree per host, because files at a shared plugin root (`hooks.json`, `rules/`) are picked up by the wrong host |
| `.claude/settings.json`, `.agents/hooks.json` | hook registrations, merged into existing files, never replacing them. Hooks live in settings because plugin-folder hooks do not load in every mode. Hook commands use project-relative paths (`$CLAUDE_PROJECT_DIR`), never absolute ones, so they keep working in every git worktree. |
| `atelier.lock.json` | kit version, and a content hash for every file it wrote |

It never writes to `~/.claude`, `~/.gemini` or any other user folder, and `doctor` warns when it finds atelier there.

Two other routes work as fallbacks, at no extra cost: the repo keeps a `skills`-compatible layout, so `npx skills add corado-mx/atelier` installs the skills only; and it ships a Claude Code marketplace manifest, always documented with `--scope project`. We do not ship a clone-and-setup script, home-folder links or `agy plugin install` instructions, because all three install globally.

### Updates

`sync` compares each installed file's hash with the lock. Files the kit wrote and nobody changed are updated. Files someone edited are reported as conflicts and left alone. Files the kit did not create are never touched. `--dry-run --json` prints the plan first. This follows the `skills` CLI lock file and shadcn's dry-run plan.

### What goes into git

This is the decision the owner needs to make. See [Decision needed](#decision-needed).

## The atelier CLI

Package `@corado-mx/atelier`, run with `npx @corado-mx/atelier <command>`.

| Command | Does |
|---|---|
| `install` | writes the kit into this repo for both hosts, merges hook registrations, writes the lock |
| `doctor` | checks what is installed, versions, hashes, hooks registered, folder layout, shared configs, vendor skills, anything installed globally |
| `new skill\|agent\|hook\|command <name>` | scaffolds from a template, with an eval case |
| `eval [name]` | runs evals for one item or all, with a score threshold and a cost ceiling |
| `sync` | updates to the kit version in `package.json` or the latest, without overwriting local edits |
| `uninstall` | removes exactly what the lock lists |

**Command pattern.** Every command implements one interface: `parse` (pure, returns every refusal at once) → `preflight` (read-only checks, writes nothing when it refuses) → `run` → `print`. Every command takes `--json` and `--dry-run`. Inputs have explicit inline, file and stdin variants (`--x`, `--x-file`, `--x-stdin`), and a flag has the same kind in every command.

**Ports and adapters.** Commands are use cases. The file system, Claude Code, Antigravity, git, GitHub and the npm registry are adapters behind ports, with an in-memory fake for each. One file, the composition root, picks real or fake adapters.

**Three ways to use it.** As a child process (`npx … --json` from any language or CI), as a typed programmatic API, and as a custom CLI where a repo mounts extra commands beside the built-ins under one `--help`.

**Framework.** None. Node's built-in `node:util` `parseArgs`, in token mode, kept in one adapter file, with our own command interface and a flag registry that fixes each flag's kind across commands. It is stable, has no dependencies, starts fastest, and is the only option that can report every refusal in one pass: no framework collects all errors, and citty, the fastest framework, silently ignored a mistyped `--dry-run` and ran for real. citty, Clipanion and Effect's CLI are also not on a stable release line. Commander (stable, ESM only) is the fallback if the hand-written layer grows too large. Prior art for the shape: GitHub CLI's options, factory and injectable run function, and gcx's written rules for agent-driven CLIs ([distribution](../../research/skill-collections/distribution-and-cli.md)).

## Repo conventions

### `AGENTS.md` layering

| Layer | File | Published | Holds |
|---|---|---|---|
| Private | a user-level instructions file on the developer's machine | never | personal context: accounts, local paths, private notes |
| Repo | `<repo>/AGENTS.md`, plus a one-line `CLAUDE.md` that contains `@AGENTS.md` | yes | how to build, test and work in this repo. Ends with one line pointing at the atelier kit |
| Shared | atelier skills, hooks and commands | yes, in this repo | rules for every repo: reviews, ticket ids, squash merges, secrets, coding guidelines |

Shared rules are never copied into a repo's `AGENTS.md`. Pitfalls the research found, and how we handle them:

- A root `CLAUDE.md` turns off Claude Code's own reading of nested `AGENTS.md` files, so every nested `AGENTS.md` gets its own one-line `CLAUDE.md`. `doctor` checks this.
- Antigravity does not load an `AGENTS.md` below the folder it was opened in. Package-specific rules in a monorepo go in root-level scoped rules (`.agents/rules/*.md` with a glob trigger, `.claude/rules/` with path scoping), generated by `install`.
- A repo's `AGENTS.md` never imports files outside the repo, because Claude Code asks for approval and silently skips them if declined.
- A Claude Code plugin cannot ship an always-on instruction file, so the kit's short rule card is injected by a `SessionStart` hook there, and shipped as an always-on rule in Antigravity.

### Folder layout for every package

```
<package>/
  src/                production code
  test/
    src/              shared test code: fixtures, builders, fakes, contract suites, page and component models
    unit/             one unit, in-memory adapters, no I/O
    integration/      real adapters (database, file system, HTTP) in containers or temp folders
    functional/       a whole feature through its public interface (CLI command, API) with real wiring and fakes only at the edges
    e2e/              the deployed system, through a browser or HTTP
```

Other kinds (contract, performance, probes) get `test/<kind>/` only when needed. Vitest files end in `.test.ts`, Playwright files in `.spec.ts`, shared port contract suites in `.contract.ts` under `test/src`. Each kind has its own script (`test:unit`, …), its own Vitest project or Playwright project, and its own CI lane: unit and integration on every PR, functional on every PR that touches the feature, e2e on previews, nightly and after each deploy.

Enforced by dependency-cruiser: `src` never imports `test`, and a test kind imports only `src` and `test/src`. `doctor` checks the folders and scripts.

### Coding guidelines

| Rule | Enforced by |
|---|---|
| No `enum`; use an `as const` object and a union type | ESLint `no-restricted-syntax` (`TSEnumDeclaration`). TypeScript's `erasableSyntaxOnly`, which t3code, Effect and Astro use, would also ban constructor parameter properties, which our composition-root style relies on, so we use the lint rule instead. |
| No `#private` fields; use `private` or `protected` | ESLint `no-restricted-syntax` |
| No default exports | `import-x/no-default-export` (tool config files exempt) |
| No export lists; export at the declaration | ESLint `no-restricted-syntax` (`ExportNamedDeclaration[declaration=null]`), tested before shipping |
| JSDoc with a description on every class, constructor, method (private too), function, named arrow function, class field, and exported type and its members, in `src/` | `jsdoc/require-jsdoc` and `jsdoc/require-description` with extra contexts |
| No `any`, no unsafe casts | typescript-eslint `strict-type-checked`, `consistent-type-assertions: never` (`as const` allowed) |
| Prefer type guards, discriminated unions, `satisfies` | review only |
| Prettier formatting | `prettier --check` |
| No unused files, exports or dependencies | knip |
| No circular imports | dependency-cruiser |
| Tests never touch real config, cache or `.env`; temp folders cleaned in `finally` | a shared Vitest setup file that clears credentials and git variables from the environment before every test, plus a helper that fails if a test writes outside its temp folder. Fakes fail loudly on any method a test did not configure (as t3code's do) |
| Tests that fail if a refusal, guard, cleanup or flag check is removed | review; mutation testing on the CLI's guards later |
| Docs, demos and skills tested offline | CI |
| No secrets in git or packages | gitleaks, plus a pack check that refuses `.env` and credential files in a tarball |
| Page and component models: compose before inheriting, no public locators, parts are `readonly` fields assigned in the constructor body, one `rendered()` readiness check that waits on perceivable signals, state-changing actions that prove their own result, positive boolean names, typed return values, no pass-through methods | review (`pr-review` and `test-reviewer` checklists). Because a typed value is read once, tests assert it with `expect.poll(() => model.getCount())` or a custom matcher that takes the model, never a plain `expect`, so retrying is not lost. A lint rule can catch the plain form later. |

Local gates before every PR, run the same way in CI: typecheck, lint, format check, unused code, tests, secret scan. A PR does not open with a failing gate. `pnpm check` runs them all, and `pnpm check:changed` runs them for touched packages only. In CI, one aggregate `check` job is the only required status, so adding a lane never means editing branch protection.

### Dependencies and warnings

Every corado-mx repo, atelier included, follows this from its first commit.

**Workflows.** Top-level `permissions: {}`, with each job granting only what it needs. Every action, including GitHub's own, is pinned to a full commit SHA (zizmor's default policy; some published hardening guides exempt `actions/*`, and we do not). Node 24 action majors only, since GitHub removed Node 20 from its runners. No PR code checked out in `pull_request_target` or `workflow_run`.

**Publishing.** npm packages (the CLI and shared configs) are versioned with Changesets and published with npm trusted publishing (OIDC, with provenance) from a separate job that only receives the built tarballs, as t3code and tRPC do. No npm token exists. Container images for the platform are built once and promoted by retagging the same digest with `crane tag`, which keeps the digest unchanged.

**LTS safe.** Runtimes and toolchains use LTS lines only: the latest Node LTS (`.node-version` and `engines`), never the Current line, and the LTS or stable channel of anything else that has one. Dependencies, pnpm (`packageManager` field) and TypeScript use their latest stable release, never a pre-release, beta or release candidate. GitHub Actions are pinned to the full commit SHA of their latest release, with the version in a comment.

**Renovate keeps it current.** It follows Node's LTS line only, ignores unstable versions, and waits a `minimumReleaseAge` of 3 days before adopting a new version, so a release that is pulled for being malicious or broken never lands. Updates are grouped. Patch and minor updates merge automatically when CI is green. Majors open a PR for review.

**CI fails on any warning.**

| Check | Fails when |
|---|---|
| Install | lockfile not frozen, a peer dependency is missing or mismatched (`strictPeerDependencies`), an engine does not match (`engineStrict`), a dependency's build script is not approved (`strictDepBuilds`), a package's trust level drops (`trustPolicy: no-downgrade`), a deprecated package is installed (`pnpm audit deprecations`), or install prints any other warning |
| Lint | any warning (`--max-warnings=0`), an unused disable comment (`reportUnusedDisableDirectives: "error"`), or a disable comment with no reason |
| TypeScript | any error under `strict`; a suppression comment without a ticket id |
| Audit | `pnpm audit --audit-level=info` reports any advisory (the default level skips `info`) |
| Unused and duplicate dependencies | knip reports anything, or `pnpm dedupe --check` finds duplicates |
| Workflows | actionlint or zizmor reports anything, a workflow uses a deprecated action or runtime, or the run produces any warning annotation. A test also parses every workflow and fails if a job that installs or builds holds write permissions or secrets (adapted from t3code's workflow credentials test, MIT) |

pnpm settings in `pnpm-workspace.yaml`: `strictPeerDependencies`, `engineStrict`, `minimumReleaseAge`, a `catalog:` for shared versions, an explicit allow list of packages that may run install scripts, and, where the pnpm version supports it, a rule that stops dependencies from installing agent skills into the repo.

The shared CI template in atelier carries these checks, so a new repo gets them by default. Most install warnings now have a native fatal setting. For the rest (unused overrides, Node runtime warnings, unannotated stderr), the install step scans its own output and fails on any warning. The aggregate `check` job lists the run's jobs and reads each one's annotations through GitHub's API (`actions: read`, `checks: read`), and fails if any has the warning level. None of the large projects we studied goes this far; this is stricter than common practice, on purpose. `minimumReleaseAge` is set both in Renovate and in `pnpm-workspace.yaml`, so a manual `pnpm add` respects it too. A scheduled audit also runs daily, so a new advisory is found even when no PR is open.

### Pull requests

Squash merge only, with a Conventional Commit title, checked by a workflow. Branch names start with the ticket id. A size label on every PR, counted in effective lines (no tests, lockfiles, generated files or whitespace), where extra-large fails unless a `size-exception` label gives a reason. The PR template has a `Regression check:` line and records the writing and reviewing models, which must differ. Security-sensitive changes, including any hook, get an extra review by Fable.

## Testing the kit

| Layer | What | When |
|---|---|---|
| Agent context budget | the byte size of always-loaded agent text (rule card, `AGENTS.md`, skill descriptions) is committed; a PR that grows it fails unless a maintainer adds a label. Adapted from t3code (MIT) | every PR |
| Static checks | `claude plugin validate --json`, frontmatter schema (including YAML traps such as an unquoted `: ` that makes installers silently drop a skill), `SKILL.md` size, links resolve and are pinned, `NOTICE.md` covers every copied file, plugin manifests in sync, host tool names valid, gitleaks, and the zero-warning checks above | every PR, free |
| Guard tests | replay a labeled command corpus through each hook; harmless near-twins must pass; malformed input and a missing tool must block | every PR |
| CLI tests | a cold-start budget test that fails if a command imports heavy modules eagerly (as t3code does), unit with fakes, functional runs of each command with `--json` in temp folders, and an e2e that packs the tarball, installs it as a consumer would into a scratch repo on both hosts' layouts, and runs `doctor` | every PR |
| Trigger evals | per skill, prompts that should and should not load it, including near misses | PRs that touch the skill, and nightly |
| Behavior evals | with and without the skill, graded by checks that need no judge model where possible | PRs that touch the skill, and nightly |
| Antigravity | a short manual protocol per release, until a scriptable eval runner exists there | each release |

Evals use the `claude plugin eval` case format (`evals/<case>/prompt.md` and graders), because it loads the whole plugin including agents and hooks and can fail CI on a threshold. It does not load a project's `.claude/` folder, so atelier's source tree is itself a valid plugin directory. The threshold is set explicitly per suite, and report publishing is turned off, because reports publish by default for some sign-ins. `skill-creator` stays a tool for tuning a description in a session. Evals that call a model never run on pull requests from forks.

A skill with no eval case does not merge. A discipline skill that does not beat the no-skill baseline is cut, as gstack did with its debugging and security skills. An evidence ledger (`docs/evidence.md`) has one row per skill: helps, no effect, untested (with a plan and a date), or kept for safety.

Gate policy files (size limits, context budget, allowed hosts) are read from the base branch in CI, so a PR cannot relax its own gate.

## Build order

Each outcome is checkable. No build tickets exist yet; one ticket per outcome is created from this list once the design is approved.

1. **Loading is proven on both hosts.** A spike shows, in a fresh clone and a new worktree, that a plugin folder in `.claude/skills/` and `.agents/plugins/` loads skills, agents and hooks; that the Antigravity hook names and its `SessionStart` event fire; whether `.agents/plugins.json` can point at the Claude folder without leaking files between hosts; and how long a guarded call takes under each install option.
2. **atelier has its own `AGENTS.md` and one-line `CLAUDE.md`,** `NOTICE.md`, Renovate, and a CI with the static checks, gitleaks and every zero-warning check, green with zero warnings.
3. **The shared configs and CI template are published,** with a test per rule that proves the rule fails on a violation.
4. **The CLI installs per project:** `install`, `doctor` and `uninstall`, with `--json`, `--dry-run`, the lock file and fakes for every port, published to npm.
5. **Guard hooks pass their replay tests** and a Fable security review.
6. **First-wave skills, the `reviewer` agent and `/pr-review` ship with evals,** and the eval job runs in CI.
7. **`sync`, `new` and `eval` work,** and the marketplace and `skills` fallbacks are documented.
8. **atelier is installed in its own repo and in `platform`,** `doctor` is green, and a real PR has been reviewed through the kit by a different model.

Later waves follow the server and skeleton steps.

## Decision needed

**Should the installed kit be committed to each repository, or stay git-excluded?**

The current rule says the kit is installed per project and git-excluded. The research shows a cost: guard hooks only run if they are registered, and a fresh clone, a new worktree, a cloud agent or a new machine has no kit and no guards until someone runs `install`. Git-excluded files are not copied into new worktrees, and we use one worktree per task. gstack tried a per-project install and dropped it because hook paths into worktrees broke. Reviewers also cannot see which kit version a repo uses.

| Option | Committed | Trade-off |
|---|---|---|
| A. Keep everything git-excluded | nothing | Simplest and matches the current rule. Every fresh clone and new worktree runs unguarded until `install`. Hooks go in `.claude/settings.local.json`. |
| B. Commit the lock file and hook registrations only (recommended) | `atelier.lock.json`, `.claude/settings.json`, `.agents/hooks.json` | Reviewers see the version and the guards. Hooks call `npx @corado-mx/atelier@<locked version> guard`, so they work before `install` runs, at the cost of a slower guarded call (measured in the first build outcome). Skills and agents stay git-excluded. |
| C. Commit the whole installed kit | everything | Every clone is complete with no install step, but each repo carries a copy of the kit, and updates become large diffs. |
