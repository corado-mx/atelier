# atelier

The agent kit for the corado-mx repositories: skills, subagents and hooks shared by Claude Code and
Google Antigravity, installed per project at a pinned version. The repository root is the plugin root.

## Skills

| Skill             | What it does                                                                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `using-atelier`   | Routes a task to the right atelier skill, and explains install, `doctor` and `sync`                                                                                |
| `model-routing`   | Decides which model writes, reviews and security-reviews each change, from the project's `atelier.roles.json`; reports a missing model instead of substituting one |
| `handoff`         | Writes a self-contained brief to a file so another agent can continue the work on either host                                                                      |
| `author-kit-item` | Adds a skill, subagent or hook rule to atelier: eval first, then the checks                                                                                        |

## Repository layout

The repository root is the plugin root.

```text
.claude-plugin/   plugin manifest (plugin.json); the whole repo loads as the `atelier` plugin
skills/           one folder per skill: SKILL.md, plus optional references/ and scripts/
agents/           subagent definitions, such as reviewer.md
evals/            eval cases, one folder per <skill>.<case>: prompt.md, graders/, fixtures/
scripts/          repo tools and their tests: the eval gate (eval-gain.mjs), test runner, plugin checks
tools/            pinned tool installs with their own lockfiles; eval-cli/ pins the Claude Code CLI for evals
docs/             design/<feature>/DESIGN.html, benchmarks/<date>/BENCHMARK.html, evidence.md
LICENSES/         full texts of third-party licenses we ship (Apache-2.0)
.github/          CI workflows, the shared setup action, PR template, CODEOWNERS
packages/cli/     planned: the @corado-mx/atelier CLI (install, doctor, sync, new, eval); not created yet
```

Root files: `AGENTS.md` (rules for agents working here), `CLAUDE.md` (imports `AGENTS.md`), `NOTICE.md` (credit for every copied or adapted file), `package.json` and `pnpm-workspace.yaml` (dev tooling only).

## Checks

| Check              | Command                                                      |
| ------------------ | ------------------------------------------------------------ |
| Skill rules        | `pnpm check:skills`                                          |
| Plugin manifest    | `claude plugin validate .`                                   |
| Script tests       | `pnpm test:scripts`                                          |
| Evals, kept local  | `claude plugin eval . --no-publish --json evals-result.json` |
| Gain over no skill | `node scripts/eval-gain.mjs evals-result.json`               |

Evals call a model. In CI they run only after a maintainer adds the `run-evals` label to a pull
request, never for forks.
