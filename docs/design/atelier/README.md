# atelier: design

Status: draft, waiting for the owner's approval. No build work starts until this is approved.

atelier is the agent kit for the corado-mx repositories. It gives Claude Code and Google Antigravity the same skills, subagents, hooks, commands and MCP server configs. It installs into each project, never into a user's global folders. It also defines the conventions every corado-mx repo follows, and ships the shared configs and checks that enforce them.

This design builds on the research in [`docs/research/skill-collections/`](../../research/skill-collections/README.md). Links into that folder name the file that backs each choice.

## Goals and limits

Goals:

1. One command puts the whole kit into a repository for both hosts: `npx @corado-mx/atelier@<version> install`, always with a pinned version.
2. Rules that a machine can check are enforced by lint, CI or a hook. Skills explain them; they are not the only guard.
3. Every skill proves its worth with an eval before it ships, and a skill that does not beat a plain prompt is cut.
4. Shared rules live once, in atelier. Each repo's `AGENTS.md` describes only that repo.
5. Copied work is credited, pinned to its source commit, and only taken where the license allows.
6. Zero dependency errors, issues or warnings, on the latest safe versions (LTS runtimes, latest stable packages), in every repo from its first commit. CI fails on a warning; it never just prints one.

Out of scope for now: skills for apps that do not exist yet, a public marketplace listing, a hosted docs site, and output styles (Antigravity has no equivalent; see [agent kit formats](../../research/skill-collections/agent-kit-formats-and-guardrails.md)).

## What the kit contains

| Part | Claude Code | Antigravity | Notes |
|---|---|---|---|
| Skills | `skills/<name>/SKILL.md` | `skills/<name>/SKILL.md` | Same files. Both hosts read `name`, `description` and `disable-model-invocation`; other keys are host-specific. Claude Code namespaces plugin skills (`/atelier:pr-review`). |
| Subagents | `agents/<name>.md` | `agents/<name>.md` | Written once, generated per host: a `tools:` entry the host cannot resolve stops a Claude Code subagent from launching and can hang an Antigravity one. Claude Code agents can only pick Claude models, and Antigravity agents only Gemini tiers. |
| Hooks | `SessionStart`, `PreToolUse`, `PostToolUse`, `Stop` | `SessionStart`, `PreToolUse`, `PostToolUse`, `Stop` | One guard, `.atelier/guard.mjs`, bundled with no dependencies (Claude Code does not install dependencies for a plugin folder), two registrations. Antigravity tool names are `run_command`, `read_file`, `write_file`, `edit_file`, kept in one per-host map that a static check validates. An Antigravity `PostToolUse` hook cannot send feedback to the model, so feedback there goes through `Stop`. |
| Commands | none | none | Every skill is already a slash command on both hosts; a person-only action is a skill with `disable-model-invocation: true`. |
| MCP configs | `.mcp.json` | `.agents/mcp_config.json` | Entries merged by `install`, with no secrets and pinned versions. |
| Always-on rules | not possible from a plugin; a `SessionStart` hook injects the kit's short rule card | `rules/atelier.md` (`trigger: always_on`) | Kept under 2 KB. It carries the few rules that measured best when always loaded, such as a five-bullet test-writing memo and a four-sentence failure policy from e2e-skills. In its measurements the memo raised failure-path fault detection sharply against no instruction file, and the failure policy passed its gate in the instruction file but not inside a skill file. Delegation briefs repeat it. |
| CLI | `@corado-mx/atelier` on npm | same | Installs, checks, scaffolds, evaluates and updates the kit. |
| Shared configs | `@corado-mx/eslint-config`, `@corado-mx/tsconfig`, `@corado-mx/dependency-cruiser-config`, knip and Prettier presets | same | Published from this repo, used by every corado-mx package. |

## The skills

Each skill is labeled **reuse** (taken nearly as-is, with credit), **adapt** (structure or ideas taken, rewritten for our stack) or **write** (no good source). **Install** means we point at the vendor's own skill and do not copy it, so it stays in step with the tool's version.

### First wave

These ship with the first release. They cover how we plan, write, review, test and release, whatever the stack.

| Skill | Label | Based on | Why |
|---|---|---|---|
| `using-atelier` | adapt | pstack's hub skill | One entry point that routes to the right skill, and explains install, `doctor` and `sync`. Keeps every other skill small. The rule card points to it; it stays model-invocable with a narrow description ("which atelier skill fits this task"). |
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
| `release-train` | adapt | gstack `ship` and `land-and-deploy` (MIT) | The one release skill: build once, promote the same image from nightly to stable; later waves add references to it rather than new release skills. A merge or an HTTP 200 is never "deployed". Written rollback step. The model never starts a release on its own (`disable-model-invocation`). |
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
| Skeleton: release | references added to `release-train` (image promotion with `crane tag`, breaking-change gates, rollback on one host), plus `flags` (flagd and flag expiry, write), `otel-instrumentation` (reuse Dash0) and `openfeature` (reuse) | write ([release](../../research/skill-collections/release-and-observability.md)) |
| Install from vendors | Storybook, shadcn/ui, Playwright (`playwright-cli`), Drizzle (its skill ships only in a release candidate today, so we wait for a stable release), Turborepo, Sentry | `atelier doctor` detects them and says how to install. We never copy them. |

Principle skills from pstack (MIT) and `codebase-design` from mattpocock (MIT) are candidates for reuse once evals show they help in our repos.

## Agents, hooks and commands

### Subagents

| Agent | When | Definition |
|---|---|---|
| `reviewer` | first wave | No shell and no write tools: read and search only, plus Linear through its read-only endpoint. Shell access cannot be limited to safe commands in agent frontmatter on either host, and "read-only" git commands can still write or run code (`-c core.pager`, `--output`). So the caller prepares a review package (the diff from a recorded base commit, the changed files, the ticket or spec, the standards, the writer's model, and the author's report marked as unverified) and the agent reads only that. Output: a verdict, then findings with id, severity (blocker, should, nit), `path:line`, quote, evidence and fix, then "declined to judge" and the reviewer's model. The rubric lives in `pr-review`; the agent stays thin. |
| `ui-reviewer`, `test-reviewer`, `infra-reviewer` | with their wave | Same shape and the same tool limits, one concern each. They stay thin and earn their place by being a different model: two QA collections measured extra review agents and removed them when they added cost without catching more. `test-reviewer` uses stable smell ids, a verdict per finding (confirmed, false positive, needs context) and a check that each new test fails on the base revision (adapted from e2e-skills and petrkindlmann/qa-skills). |
| `ci-watcher`, `release-verifier` | skeleton | Watch checks until green or red; verify a deploy with release health and smoke checks. |

"A different model reviews" cannot be a model field in an agent file, because each host only offers its own models. The caller picks the reviewer from the roles in `atelier.roles.json` (writer, reviewer, security reviewer) and runs it on the other host or through that host's CLI. `pr-review` records both model ids in the PR, and a CI check fails if they match.

### Hooks

**What they are.** Hooks stop accidents by agents. They are not security boundaries: a hook reads command text, and the shell runs meaning. The real controls are GitHub branch rulesets, GitHub secret scanning with push protection, the CI secret scan, CODEOWNERS on agent configuration, and credentials that cannot do dangerous things (for example, no credential on a developer machine can apply infrastructure or publish packages). The kit's docs say this plainly.

**One guard.** Every hook runs one guard, written in TypeScript and bundled into a single dependency-free file, `.atelier/guard.mjs`, with a rule table per hook. Rules are tested by replaying a labeled corpus of commands, including harmless near-twins, as gstack does.

**Failure direction.** A rule that must hold is a deny, because an "ask" becomes a warning in headless Claude Code sessions. Deny rules fail closed. In Claude Code they are registered with `"onFailure": "block"` (Claude Code 2.1.295 or later). Antigravity has no such setting and fails open on any non-zero exit, so the guard catches its own errors and prints a deny decision; only a hard crash or a timeout lets a call through there. Ask rules become `force_ask` on Antigravity. `doctor` enforces the minimum host versions.

**Matching.** The guard parses the whole command line, not its first word. It unwraps wrappers (`bws run --`, `env`, `sh -c`, `bash -c`, `timeout`, `xargs`, `ssh <host>`) and chained commands, and applies the same rules to PowerShell. File rules cover every way to read a file: the read tool (`Read`, `read_file`), the search tool (`Grep`) and `@file` mentions. Tool names come from one per-host map that a static check validates; MCP tools use each host's full name (`mcp__plugin_<plugin>_<server>__<tool>` in Claude Code, `call_mcp_tool|mcp_.*` in Antigravity).

| Hook | Event and matcher | Decision | Wave |
|---|---|---|---|
| Kit rule card | `SessionStart` | inject the kit's short rule card; if the kit is not installed in this clone or worktree, tell the agent to run the pinned `install` | first |
| Guard self-protection | `PreToolUse` on edit, write and shell tools | deny changes to `.claude/settings*.json`, `.agents/hooks.json`, `.agents/plugins/`, `.claude/skills/atelier/`, `.atelier/`, `atelier.lock.json` and `.mcp.json` except through `atelier install` or `sync`. A changed settings file reloads mid-session, so this rule protects every other one | first |
| Protect the default branch | `PreToolUse` on shell | deny any push whose destination resolves to the default branch (a bare push while on it, `HEAD:main`, `+main`, `--mirror`, `--all`), any force push without `--force-with-lease`, `gh pr merge --admin`, and `gh api` calls that write refs | first |
| No secrets in commits | `PreToolUse` on shell, `git commit` and `git push` | deny when gitleaks finds a secret in what the command records: on commit, the staged changes plus tracked files that `-a` or a chained `git add` would stage; on push, the outgoing commits. Never ignored files, so a local `.env` does not block every commit | first |
| No printing secret values | `PreToolUse` on shell and the read and search tools | deny `env` and `printenv` (also under `bws run --`), `bws secret get` and `list`, `gh auth token`, `gh auth status --show-token`, and reading `.env` or key files by any tool. A net for mistakes; it cannot catch every form | first |
| Account and identity | `PreToolUse` on shell | deny every `gh auth` command except a plain `status`, and commands prefixed with `GH_TOKEN=` or `GH_CONFIG_DIR=` | first |
| Ticket id in branch names | `PreToolUse` on shell, `git push` and `gh pr create` | deny when the destination branch does not start with a ticket id. Bot branches (`renovate/*`, `changeset-release/*`) are exempt | first |
| No bypassing local gates | `PreToolUse` on shell | deny skipping git hooks (`--no-verify`) and installing without a frozen lockfile | first |
| Lint and format after edits | `PostToolUse` on edit and write tools in Claude Code; in Antigravity, where `PostToolUse` cannot talk back, the `Stop` gate below reports it | report only | first |
| Local gates before stopping | `Stop` | block once while typecheck, lint or unit tests fail in touched packages. A second stop is allowed (Claude Code's `stop_hook_active`; a counter on Antigravity), so the agent never loops. Failures that already exist on the base branch are reported, not blocked | first |
| No edits to generated files and applied migrations | `PreToolUse` on edit and write tools | deny | skeleton |
| No manual releases | `PreToolUse` on shell | deny version tags, `gh release create`, and retagging images to stable | skeleton |
| Infrastructure guard | `PreToolUse` on shell, for `tofu`, `ansible-playbook`, `podman` and `restic`, also inside wrappers and `ssh` | deny `tofu destroy`, a bare `tofu apply`, `-auto-approve`, flags injected through `TF_CLI_ARGS*`, piped approvals and `-lock=false`. Plan binding: when `tofu plan -out` runs, the guard records the plan file's hash and a summary from `tofu show -json`; `tofu apply <plan>` then asks with that summary, and is denied if the file changed or the plan destroys a protected resource. Ask for `force-unlock`, every real `ansible-playbook` run, Podman volume removal and prune, and restic `forget`, `prune` and `unlock`. Tested against the 86-command corpus from the research. Protected resources pair `prevent_destroy` with OpenTofu's `destroy = false`, because `prevent_destroy` vanishes when the block is deleted | server |

Every hook change gets a review from the security reviewer role (by default Claude Fable) before merge. The guard engine is ours and kept small: `nrzz/claude-code-guardrails` and `cc-safety-net` (both MIT) do not install per project for both hosts with a pinned version, so we borrow their rule ideas and test corpora with credit.

### Commands

There is no `commands/` folder. Both hosts run every skill as a slash command (Claude Code namespaces plugin skills, for example `/atelier:pr-review`), and both honour `disable-model-invocation: true`, so an action only a person should start is a skill with that flag. Examples: `release-train`, `promote-stable`, `rollback`, `restore-drill`, `infra-plan`. `check` (run the local gates) stays model-invocable.

### MCP configs

`install` merges server entries into `.mcp.json` for Claude Code and `.agents/mcp_config.json` for Antigravity, and records each entry in the lock. Project MCP servers can connect without a prompt in non-interactive Claude Code runs, so the kit only ships servers that are safe to start unattended. First wave: Linear, with a read-only entry for reviewers. Later: Penpot (the local endpoint or the keyless OAuth URL), Sentry, Playwright (pinned to an exact version), shadcn. No MCP server for the secrets manager. A static check refuses any committed MCP URL or argument that carries a token, key or password.

## Skill structure

```
skills/<name>/
  SKILL.md              entry point, under 200 lines and 20,000 bytes
  references/<topic>.md loaded only when needed, one topic per file
  scripts/<tool>.mjs    deterministic helpers, Node, no dependencies, --json output

evals/<skill>.<case>/   at the plugin root, where claude plugin eval finds them
  prompt.md
  graders/<check>.md
```

Eval cases live at the plugin root, not inside skill folders, and are left out of what `install` copies into a project.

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

`npx @corado-mx/atelier@<version> install` writes into the current repository only:

| Path | What |
|---|---|
| `.claude/skills/atelier/` | the kit as a Claude Code plugin folder, with `.claude-plugin/plugin.json`. Claude Code loads it as `atelier@skills-dir` after the workspace trust prompt, with no marketplace step. |
| `.agents/plugins/atelier/` | the same kit as an Antigravity workspace plugin. The CLI renders a separate tree per host, because files at a shared plugin root (`hooks.json`, `rules/`) are picked up by the wrong host |
| `.claude/settings.json`, `.agents/hooks.json` | hook registrations, merged into existing files, never replacing them. Hooks live in settings because plugin-folder hooks do not load in every mode. Hook commands use each host's own way of finding the project folder (`$CLAUDE_PROJECT_DIR` in Claude Code; Antigravity's equivalent, confirmed in build outcome 1), never absolute paths, so they keep working in every git worktree. |
| `.atelier/guard.mjs` | the bundled guard that every hook runs |
| `.mcp.json`, `.agents/mcp_config.json` | MCP server entries, merged |
| `.agents/rules/*.md`, `.claude/rules/*.md` | scoped rules for monorepo packages, generated from each package's `AGENTS.md` |
| `atelier.lock.json` | kit version, a content hash for every file the kit owns, and, for shared files such as `.claude/settings.json`, the exact entries it merged with a hash of each |

It never writes to `~/.claude`, `~/.gemini` or any other user folder, and `doctor` warns when it finds atelier there.

Two other routes work as fallbacks, at no extra cost: the repo keeps a `skills`-compatible layout, so `npx skills add corado-mx/atelier` installs the skills only; and it ships a Claude Code marketplace manifest, always documented with `--scope project`. We do not ship a clone-and-setup script, home-folder links or `agy plugin install` instructions, because all three install globally.

### Updates

`sync` compares hashes with the lock. Kit-owned files are compared whole. In shared files it compares only the entries atelier merged, so a user's own settings never cause a conflict. Anything unchanged is updated; anything someone edited is reported as a conflict and left alone; anything the kit did not create is never touched. `--dry-run --json` prints the plan first. `sync` never moves to a kit version younger than the 3-day minimum release age. This follows the `skills` CLI lock file and shadcn's dry-run plan.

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
| `uninstall` | removes the kit-owned files and only the merged entries the lock lists, leaving the rest of shared files intact |

**Command pattern.** Every command implements one interface: `parse` (pure, returns every refusal at once) → `preflight` (read-only checks, writes nothing when it refuses) → `run` → `print`. Every command takes `--json` and `--dry-run` (on read-only commands such as `doctor`, `--dry-run` is accepted and changes nothing). With `--json`, every command prints one envelope: `{ ok, command, data, refusals, warnings }`. Exit codes are fixed: 0 success, 1 refused or a check failed, 2 usage error, 3 internal error. Inputs have explicit inline, file and stdin variants (`--x`, `--x-file`, `--x-stdin`), and a flag has the same kind in every command.

**Ports and adapters.** Commands are use cases. The file system, Claude Code, Antigravity, git, GitHub and the npm registry are adapters behind ports, with an in-memory fake for each. One file, the composition root, picks real or fake adapters.

**Three ways to use it.** As a child process (`npx … --json` from any language or CI), as a typed programmatic API, and as a custom CLI where a repo mounts extra commands beside the built-ins under one `--help`.

**Framework.** None. Node's built-in `node:util` `parseArgs`, in token mode, kept in one adapter file, with our own command interface and a flag registry that fixes each flag's kind across commands. It is stable, has no dependencies, starts fastest, and is the only option that can report every refusal in one pass: no framework collects all errors, and citty, the fastest framework, silently ignored a mistyped `--dry-run` and ran for real. citty, Clipanion and Effect's CLI are also not on a stable release line. Commander (stable, ESM only) is the fallback if the hand-written layer grows too large. Prior art for the shape: GitHub CLI's options, factory and injectable run function, and gcx's written rules for agent-driven CLIs ([distribution](../../research/skill-collections/distribution-and-cli.md)).

## Repo conventions

### `AGENTS.md` layering

| Layer | File | Published | Holds |
|---|---|---|---|
| Private | the developer's user-level instruction files, one per host (Claude Code's and Antigravity's) | never | personal context: accounts, local paths, private notes |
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
| No `#private` fields; use `private` or `protected` | ESLint `no-restricted-syntax` on `PrivateIdentifier`, which covers `#private` fields and methods |
| No runtime namespaces | `@typescript-eslint/no-namespace` |
| No default exports | `import-x/no-default-export` (tool config files exempt) |
| No export lists; export at the declaration | ESLint `no-restricted-syntax` (`ExportNamedDeclaration[declaration=null]`), tested before shipping. It also bans `export { a } from` re-exports, which matches the no-barrel rule |
| JSDoc with a description on every class, constructor, method (private too), function, named arrow function, class field, and exported type and its members, in `src/` | `jsdoc/require-jsdoc` with `exemptEmptyConstructors: false`, getters and setters checked, and `contexts` for class fields, named arrow functions (`VariableDeclarator > ArrowFunctionExpression`) and exported interfaces and type aliases with their members (`ExportNamedDeclaration > TSInterfaceDeclaration` and similar); then `jsdoc/require-description`. Anonymous callbacks are not included |
| No `any`, no unsafe casts | typescript-eslint `strict-type-checked`, and `consistent-type-assertions: never` in `src/` (`as const` allowed). A branded-type constructor may cast once, with a disable comment that gives a reason |
| A disable or `@ts-` comment always has a reason | `@eslint-community/eslint-comments/require-description`, `@typescript-eslint/ban-ts-comment` with descriptions required, and unused disable comments reported as errors |
| Prefer type guards, discriminated unions, `satisfies` | review only |
| Prettier formatting | `prettier --check` |
| No unused files, exports or dependencies | knip, in default and `--production` mode |
| No circular imports | dependency-cruiser |
| Tests never touch real config, cache or `.env`; temp folders cleaned in `finally` | a shared Vitest setup file that clears credentials and git variables from the environment before every test, plus a helper that fails if a test writes outside its temp folder. Fakes fail loudly on any method a test did not configure (as t3code's do) |
| Tests that fail if a refusal, guard, cleanup or flag check is removed | review; mutation testing on the CLI's guards later |
| Docs, demos and skills tested offline | CI |
| No secrets in git or packages | gitleaks, plus a pack check that refuses `.env` and credential files in a tarball |
| Page and component models: compose before inheriting, no public locators, parts are `readonly` fields assigned in the constructor body, one `rendered()` readiness check that waits on perceivable signals, state-changing actions that prove their own result, positive boolean names, typed return values, no pass-through methods | review (`pr-review` and `test-reviewer` checklists). Because a typed value is read once, tests assert it with `expect.poll(() => model.getCount())` or a custom matcher that takes the model, never a plain `expect`, so retrying is not lost. A lint rule can catch the plain form later. |

Local gates before every PR, run the same way in CI: typecheck, lint, format check, unused code, tests, secret scan. A PR does not open with a failing gate. `pnpm check` runs them all, and `pnpm check:changed` runs them for touched packages only. In CI, one aggregate `check` job is the only required status, so adding a lane never means editing branch protection. It runs with `if: always()` and fails unless every job it depends on succeeded (or was skipped on purpose), because GitHub treats a skipped required check as passing.

### Dependencies and warnings

Every corado-mx repo, atelier included, follows this from its first commit.

**Workflows.** Top-level `permissions: {}`, with each job granting only what it needs. Every action, including GitHub's own, is pinned to a full commit SHA (zizmor's default policy; some published hardening guides exempt `actions/*`, and we do not). Node 24 action majors only, since GitHub removed Node 20 from its runners. No PR code checked out in `pull_request_target` or `workflow_run`.

**Publishing.** npm packages (the CLI and shared configs) are versioned with Changesets and published with npm trusted publishing (OIDC, with provenance) from a separate job that only receives the built tarballs, as t3code and tRPC do. No npm token exists, and each package's npm settings disallow token publishing, so a leaked token could not publish either. Container images for the platform are built once and promoted by retagging the same digest with `crane tag`, which keeps the digest unchanged.

**LTS safe.** Runtimes and toolchains use LTS lines only: the latest Node LTS (`.node-version` and `engines`), never the Current line, and the LTS or stable channel of anything else that has one. Dependencies, pnpm (`packageManager` field) and TypeScript use their latest stable release, never a pre-release, beta or release candidate. GitHub Actions are pinned to the full commit SHA of their latest release, with the version in a comment.

**Renovate keeps it current.** It follows Node's LTS line only, ignores unstable versions, and waits a `minimumReleaseAge` of 3 days before adopting a new version, and only counts that age from a published release timestamp. A release that is pulled within days for being malicious or broken is then much less likely to land. Updates are grouped. Patch and minor updates merge automatically when CI is green, except GitHub Actions, the toolchain (Node, pnpm, TypeScript), `@corado-mx/*` packages including the kit, and vendor skills; those, and every major, open a PR for review. Security fixes skip the waiting period but are never auto-merged.

**CI fails on any warning.**

| Check | Fails when |
|---|---|
| Install | lockfile not frozen, a peer dependency is missing or mismatched (`strictPeerDependencies`), an engine does not match (`engineStrict`), a dependency's build script is not approved (`strictDepBuilds`), a package's trust level drops (`trustPolicy: no-downgrade`), a deprecated package is installed (`pnpm audit deprecations`), or install prints any other warning |
| Lint | any warning (`--max-warnings=0`), an unused disable comment (`reportUnusedDisableDirectives: "error"`), or a disable comment with no reason |
| TypeScript | any error under `strict`; a suppression comment without a ticket id |
| Audit | `pnpm audit --audit-level=info` reports any advisory (the default level skips `info`). It runs on every PR, on purpose: an open advisory blocks merges until it is fixed |
| Unused and duplicate dependencies | knip reports anything, or `pnpm dedupe --check` finds duplicates |
| Workflows | actionlint or zizmor reports anything, a workflow uses a deprecated action or runtime, or the run produces any warning annotation. A test also parses every workflow and fails if a job that installs or builds holds write permissions or secrets (adapted from t3code's workflow credentials test, MIT) |

pnpm settings in `pnpm-workspace.yaml`: `strictPeerDependencies`, `engineStrict`, `minimumReleaseAge: 4320` (pnpm counts minutes), a `catalog:` for shared versions, an explicit allow list of packages that may run install scripts, and dependency-installed agent skills turned off for every package, not package by package. Vendor skills we choose to install are hash-locked by `atelier` instead.

The shared CI template in atelier carries these checks, so a new repo gets them by default. Most install warnings now have a native fatal setting. For the rest (unused overrides, Node runtime warnings, unannotated stderr), the install step scans its own output and fails on any warning. The aggregate `check` job lists the run's jobs and reads each one's annotations through GitHub's API (`actions: read`, `checks: read`), and fails if any has the warning level. None of the large projects we studied goes this far; this is stricter than common practice, on purpose. `minimumReleaseAge` is set both in Renovate and in `pnpm-workspace.yaml`, so a manual `pnpm add` respects it too. A scheduled audit also runs daily, so a new advisory is found even when no PR is open.

### Pull requests

Squash merge only, with a Conventional Commit title, checked by a workflow. Branch names start with the ticket id. A size label on every PR, counted in effective lines (no tests, lockfiles, generated files or whitespace), where extra-large fails unless a `size-exception` label gives a reason. The PR template has a `Regression check:` line and records the writing and reviewing models, which must differ. Security-sensitive changes, including any hook, get an extra review from the security reviewer role.

CODEOWNERS requires a human for `.github/`, the agent configuration paths (`.claude/`, `.agents/`, `.atelier/`, `atelier.lock.json`, `.mcp.json`) and the gate policy files. GitHub runs a pull request's own workflow files, so this review, not the workflow, is what stops a PR from weakening its own gate.

Bot pull requests follow their own rule. Renovate and the Changesets release PR are exempt from the ticket-branch and model-record rules. Renovate patch and minor updates merge on a green `check` with no review; majors, and any bot PR that touches workflows or hooks, wait for a human.

## Testing the kit

| Layer | What | When |
|---|---|---|
| Agent context budget | the byte size of always-loaded agent text (rule card, `AGENTS.md`, skill descriptions) is committed; a PR that grows it fails unless a maintainer adds a label. Adapted from t3code (MIT) | every PR |
| Static checks | `claude plugin validate --json`, frontmatter schema (including YAML traps such as an unquoted `: ` that makes installers silently drop a skill), `SKILL.md` size, links resolve and are pinned, `NOTICE.md` covers every copied file, plugin manifests in sync, host tool names valid, gitleaks, and the zero-warning checks above | every PR, free |
| Guard tests | replay a labeled command corpus through each hook; harmless near-twins must pass; malformed input and a missing tool must block | every PR |
| CLI tests | a cold-start budget test that fails if a command imports heavy modules eagerly (as t3code does), unit with fakes, functional runs of each command with `--json` in temp folders, and an e2e that packs the tarball, installs it as a consumer would into a scratch repo on both hosts' layouts, and runs `doctor` | every PR |
| Model check | the PR records the writing and reviewing model ids, and they differ | every PR (bot PRs exempt) |
| Trigger evals | per skill, prompts that should and should not load it, including near misses | PRs that touch the skill, after a maintainer adds a label; nightly |
| Behavior evals | with and without the skill, graded by checks that need no judge model where possible. CI fails if the skill's gain over the no-skill baseline is not positive, because `claude plugin eval`'s exit code ignores that gain | PRs that touch the skill, after a maintainer adds a label; nightly |
| Antigravity | a short manual protocol per release, until a scriptable eval runner exists there | each release |

Evals use the `claude plugin eval` case format (`evals/<skill>.<case>/prompt.md` and graders at the plugin root), because it loads the whole plugin including agents and hooks and can fail CI on a threshold. It does not load a project's `.claude/` folder, so atelier's source tree is itself a valid plugin directory. The threshold is set explicitly per suite, and report publishing is turned off, because reports publish by default for some sign-ins. `skill-creator` stays a tool for tuning a description in a session. Evals that call a model run in an isolated job inside a container, with the model key as its only secret, never on pull requests from forks, and only after a maintainer has read the PR, because the run executes the PR's hooks and skills.

A skill with no eval case does not merge. A discipline skill that does not beat the no-skill baseline is cut, as gstack did with its debugging and security skills. An evidence ledger (`docs/evidence.md`) has one row per skill: helps, no effect, untested (with a plan and a date), or kept for safety.

Gate policy files (size limits, context budget, allowed hosts) are read from the base branch in CI, so a PR cannot relax its own gate.

## Build order

Each outcome is checkable. No build tickets exist yet; one ticket per outcome is created from this list once the design is approved.

1. **Loading is proven on both hosts.** A spike shows, in a fresh clone, a new worktree, a monorepo subfolder session, a non-interactive run and a cloud session, that a plugin folder in `.claude/skills/` and `.agents/plugins/` loads skills, agents and hooks; that the Antigravity hook names and its `SessionStart` event fire; whether `.agents/plugins.json` can point at the Claude folder without leaking files between hosts; how long a guarded call takes; whether Antigravity asks for trust before running `.agents/hooks.json` and which folder its hooks run in; and what each host does when it first opens a repo that carries hook files.
2. **atelier has its own `AGENTS.md` and one-line `CLAUDE.md`,** `NOTICE.md`, Renovate, and a CI with the static checks, gitleaks and every zero-warning check, green with zero warnings.
3. **The shared configs and CI template are published,** with a test per rule that proves the rule fails on a violation.
4. **The CLI installs per project:** `install`, `doctor` and `uninstall`, with `--json`, `--dry-run`, the lock file and fakes for every port, published to npm.
5. **Guard hooks pass their replay tests** and a review by the security reviewer role.
6. **First-wave skills, the `reviewer` agent and `/pr-review` ship with evals,** and the eval job runs in CI.
7. **`sync`, `new` and `eval` work,** and the marketplace and `skills` fallbacks are documented.
8. **atelier is installed in its own repo and in a second corado-mx repository,** `doctor` is green, and a real PR has been reviewed through the kit by a different model.

Later waves follow the server and skeleton steps.

## Decision needed

**What of the installed kit goes into each repository's git history?**

The current rule says the kit is installed per project and git-excluded. That has a real cost. Guards only run where they are registered, and git-excluded files are not copied into new worktrees. We use one worktree per task, so every new worktree, fresh clone, cloud agent or new machine would run with no guards until someone runs `install`. gstack tried a per-project install and dropped it because hook paths into worktrees broke. Reviewers also could not see which guards a repo runs.

Committing anything that registers hooks has a cost too. Claude Code runs project hooks from `.claude/settings.json` even in non-interactive runs and folders that were never trusted, so a pull request that edits those files can run code on the machine of whoever checks it out.

| Option | Committed | Trade-off |
|---|---|---|
| A. Everything git-excluded | nothing | Matches the current rule. No hook arrives through git, so a malicious PR cannot add one. But every new worktree and clone runs unguarded until `install`, hooks live in `.claude/settings.local.json`, and nobody can review which guards a repo runs. |
| B. Guards committed, skills installed (recommended) | `atelier.lock.json`, the hook registrations in `.claude/settings.json` and `.agents/hooks.json`, and the bundled guard `.atelier/guard.mjs` | Guards work in every worktree and clone, offline, with no npm call per tool use. CI checks that the committed guard and registrations match, byte for byte, the files in the published package version named in the lock, so they cannot drift or be edited by hand. CODEOWNERS sends any change to those paths to a human, and Renovate never auto-merges kit updates. Skills and agents stay git-excluded: in repos with a `package.json`, `@corado-mx/atelier` is a pinned devDependency and a `prepare` script runs `atelier install` after `pnpm install`; elsewhere the `SessionStart` card tells the agent to run the pinned `npx` install. `doctor` reports a lock with missing skill files as "not installed", not as an error. |
| C. The whole installed kit committed | everything | Every clone is complete with no install step, and skill text is reviewed in each repo. But each repo carries a copy of the kit, every update is a large diff, and the same hook-file risk as B applies. |

Under B and C, contributors are told to review untrusted pull requests without starting an agent in the checkout, or in a sandbox, because the checkout's hooks would run.

**Recommendation: B.** It keeps guards everywhere work happens, makes every guard change visible and human-approved, and keeps per-repo diffs small. It changes the current "git-excluded" rule for four files, which is why it needs the owner's approval.
