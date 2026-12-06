# Skill collections: research across the stack

atelier is an agent kit for Claude Code and Google Antigravity: skills, subagents, hooks, slash commands, MCP server configs and a small CLI, installed per project. Before writing it, we studied how strong public collections are built. We read their actual skill files, scripts, hooks, evals and install code, not only their READMEs.

This folder holds what we found. It is research, not a design. The design that builds on it lives in `docs/design/atelier/`.

## How we did it

- Nine areas, each researched separately. Then fifteen full reads of single collections and topics, split between two different AI models so each could catch what the other missed, checked and corrected the area findings.
- Every repository was cloned at a fixed commit and read locally. Links point at that commit, so they keep working when the repository changes.
- Licenses were checked file by file. Where a repository has no license, or a license that does not fit an MIT project, we only link to it and learn from it.
- Each area file says how much of each source was read. Partial reads are marked.
- Research date: December 2026. Collections in this space change weekly, so treat versions and file paths as a snapshot.

## Areas

| Area | File | Headline |
|---|---|---|
| Planning and agent workflow | [planning-and-agent-workflow.md](planning-and-agent-workflow.md) | Small skills for interview, spec, tickets, implement and review, with state kept in the issue tracker. Nobody ships a Linear workflow skill. |
| Design and UI/UX | [design-and-ui.md](design-and-ui.md) | shadcn/ui and Storybook ship official skills. Nothing connects Penpot design tokens to Tailwind and component states. |
| Programming | [programming.md](programming.md) | Vendors ship thin skills that point at docs bundled in the installed package. Nothing covers the zod → OpenAPI → typed client chain. |
| Testing and QA | [testing-and-qa.md](testing-and-qa.md) | The best testing skills are short and strict. Skills themselves are proven in three layers: static checks, trigger tests and with/without behavior tests. |
| Infrastructure and operations | [infrastructure-and-operations.md](infrastructure-and-operations.md) | No collection covers a single-server stack. Destructive commands need hooks, and existing guards miss `tofu`, `podman`, `ansible` and `restic`. |
| Release and observability | [release-and-observability.md](release-and-observability.md) | Vendor skills (Sentry, OpenFeature, OpenTelemetry) are strong. Nothing covers build-once-and-promote releases or breaking-change gates. |
| Agent kit formats and guardrails | [agent-kit-formats-and-guardrails.md](agent-kit-formats-and-guardrails.md) | Both hosts load a full plugin from a folder in the repo. Hooks stop accidents but are not security controls. Strong reviews gate findings on evidence. |
| Distribution and CLI tooling | [distribution-and-cli.md](distribution-and-cli.md) | No existing route installs a full kit per project for both hosts, so a small CLI has to. A lock file with content hashes makes updates safe. Node's built-in `parseArgs` beats every CLI framework tested for strict input checking. |
| Large open-source TypeScript projects | [large-typescript-projects.md](large-typescript-projects.md) | Big projects turn review comments into lint rules and cap the size of always-loaded agent text. None fails CI on every warning, but pnpm and GitHub now make it possible. |

## The starting collections compared

| Collection | License | Strongest for | What we take | How it installs |
|---|---|---|---|---|
| [mattpocock/skills](https://github.com/mattpocock/skills) | MIT | Planning (spec, tickets, handoff), `tdd`, codebase design, a git guardrail hook, frontmatter checks | Reuse several skills with credit; adapt the review and plugin manifests | Plugin marketplace (Claude Code, Codex, Copilot), or skills.sh to copy editable files into a project |
| [garrytan/gstack](https://github.com/garrytan/gstack) | MIT | Review with specialist subagents and an evidence gate, ship / land / canary, destructive-command hooks with replay tests, a public list of skills cut after evals | Adapt the review gate, hook tiers and test approach. Too large and too tied to a global install to copy | A large setup script into the user's home folder |
| [cursor/plugins: pstack](https://github.com/cursor/plugins/tree/main/pstack) | MIT per plugin | A hub skill that routes to small principle skills, a per-role model file, evidence-only review | Adapt the hub pattern and the role file; reuse principle skills | Generated per-agent plugin trees |
| [t3dotgg/tstack](https://github.com/t3dotgg/tstack) | MIT | Cross-provider review loops, PR comments, watching a PR until it is green | Reuse `leaving-pr-comments`; adapt `sol-loop` and `babysit-pr` | Manual clone and copy |
| [pingdotgg/t3code skills](https://github.com/pingdotgg/t3code/tree/main/skills) | MIT | Evals for agent-facing text; a CLI built on ports, adapters and fakes | Adapt the eval-before-fix habit and the CLI structure | Manual copy |
| [anthropics/skills](https://github.com/anthropics/skills) | Per skill (`skill-creator` is Apache-2.0) | `skill-creator` for writing and tuning skills, `frontend-design`, `webapp-testing` | Use `skill-creator` as a development tool; adapt `frontend-design` | Claude Code plugin marketplace |
| [neonwatty/qa-skills](https://github.com/neonwatty/qa-skills) | MIT | Workflow generators, a live test runner, a skill validator | Learn from the validator and CI workflow | `claude plugin marketplace add` |
| Anne3318/qa-skills | — | Not available: the repository returned 404 during research | Nothing | — |
| [voidmatcha/e2e-skills](https://github.com/voidmatcha/e2e-skills) | Apache-2.0 | Playwright review, debug and generate skills, strict failure rules, a static scanner | Reuse the failure rules and authoring memo; adapt the reviewer | Plugin marketplace (Claude Code, Codex) |

Collections found along the way that were as useful as the starting set:

- **Official vendor skills:** Storybook, shadcn/ui, Playwright (`playwright-cli`), Sentry, OpenFeature, HashiCorp, Tailscale, Turborepo, Drizzle (inside `drizzle-kit`), Grafana. Install these from the vendor rather than copying them.
- **[obra/superpowers](https://github.com/obra/superpowers)** (MIT): one tree with manifests for many hosts, including Antigravity, and tests for its own skills.
- **[anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official)** (Apache-2.0): the `code-review` and `pr-review-toolkit` plugins.
- **[citypaul/.dotfiles](https://github.com/citypaul/.dotfiles)** (mostly MIT): the strongest hexagonal-architecture skill, with a promptfoo eval harness.
- **[vercel-labs/skills](https://github.com/vercel-labs/skills)** (MIT): the `skills` CLI, whose lock file is a good model for safe updates.
- Guard engines **[nrzz/claude-code-guardrails](https://github.com/nrzz/claude-code-guardrails)** and **[kenryu42/cc-safety-net](https://github.com/kenryu42/cc-safety-net)** (both MIT).

## Findings that hold across areas

1. **Keep skills thin and point them at live facts.** The best skills are short. They read the project (a `--json` info command, the installed package's docs) instead of carrying long, drifting rules. Vendor skills that ship inside the tool's own package stay in step with its version.
2. **A rule a machine can check belongs in a hook, a lint rule or CI, not only in prose.** Skills can be skipped; a hook runs on every tool call. But hooks fail open on both hosts unless told otherwise, and a shell-command guard can be bypassed, so treat them as accident-stoppers, not security boundaries.
3. **Trust review findings only with evidence.** Strong review skills require a file path, a quoted line and a reachable trigger before a finding can block, and run a verification pass before reporting. Reviewers start with fresh context and are split by concern.
4. **Where a rule lives changes whether it works.** One collection measured a five-line testing memo: in the always-loaded instruction file it raised fault detection from 12 of 89 to 80 of 92, while the same text inside a skill file did much worse. Keep the always-loaded text short and measured, and repeat it in briefs for subagents.
5. **Prove a skill helps before keeping it.** Three layers: free static checks on every pull request (frontmatter, size, links), trigger tests that include near-miss prompts, and behavior tests that compare runs with and without the skill. One collection deleted a debugging skill after it barely beat a plain prompt and cost more per fix.
6. **Install vendor skills; write only the glue.** Most single tools already have a good official skill. The gaps are where tools meet: Penpot tokens to Tailwind to Storybook, zod to OpenAPI to typed clients, build once and promote to stable, a single-server ops stack.
7. **Per-project install needs its own tool.** Both Claude Code and Antigravity load a plugin folder committed in the repository, but no existing installer writes the full kit there for both hosts. One collection dropped its per-project mode because hook paths into git worktrees broke, so worktrees need a deliberate answer.
8. **Licenses decide what can be copied.** Several useful sources are CC BY-SA 4.0, GPL-3.0, MPL-2.0 or unlicensed. Those are link-and-learn only for an MIT kit. Copied files are credited in one `NOTICE` file with their source commit.

## What no collection covers

These are what atelier must write itself. Each area file explains why.

- A Linear workflow skill (states, labels, writing tickets for people who were not in the conversation).
- Handoff briefs that work across Claude Code and Antigravity, and a check that the reviewer is a different model from the writer.
- The API contract chain: zod schemas → OpenAPI → generated typed client → breaking-change check.
- A composition root for ports and adapters, and the test kinds that go with it.
- Penpot tokens → DTCG → Tailwind, light and dark, and one list of component states shared by designs, stories and UI tests.
- Build-once-and-promote releases (nightly, weekly stable), flag expiry, rollback on a single host.
- Guards and skills for OpenTofu, Ansible, Podman, Caddy, Tailscale, restic and Bitwarden Secrets Manager.
- Per-project install, update and health checks for the whole kit on both hosts.

## Credits

This research leans on the work of the people and teams behind every collection listed above, in particular Matt Pocock, Garry Tan, Lauren Tan, Theo Browne and the T3 team, Jesse Vincent, Anthropic, and the vendor teams at Storybook, shadcn/ui, Microsoft Playwright, Sentry, OpenFeature, Dash0, HashiCorp and Tailscale.
