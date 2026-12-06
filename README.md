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

## Layout

```text
.claude-plugin/plugin.json   plugin manifest
skills/<name>/SKILL.md       one folder per skill; references/<topic>.md and scripts/<tool>.mjs optional
agents/<name>.md             subagents
evals/<skill>.<case>/        eval cases: prompt.md plus graders/<check>.md
scripts/                     repo tools, such as eval-gain.mjs
docs/design/<feature>/       design pages
docs/evidence.md             one row per skill: helps, no effect, untested, kept for safety
NOTICE.md                    credit for every copied or adapted file
```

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
