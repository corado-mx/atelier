---
name: author-kit-item
description: Adds or changes a skill, subagent or hook in the atelier kit itself, eval first, and runs the checks that gate it. Use when creating or editing anything under atelier's skills/, agents/ or hook rules, or when a skill's eval or size check fails. Not for writing skills for other plugins or for changing project code.
# profiles: optional
---

# Author a kit item

Every item proves its worth before it ships. Write the eval first, watch it fail, then write the item,
then run the checks. The kit's own layout:

```text
skills/<name>/SKILL.md        one folder per skill; references/<topic>.md and scripts/<tool>.mjs optional
agents/<name>.md              subagents
evals/<skill>.<case>/         eval cases: prompt.md plus graders/<check>.md
docs/evidence.md              one row per skill
NOTICE.md                     credit for every copied or adapted file
```

## Pick the kind

| Kind      | Add it when                                                   | Do not add it when                                           |
| --------- | ------------------------------------------------------------- | ------------------------------------------------------------ |
| Skill     | Agents need know-how or a procedure they get wrong without it | A lint rule, CI check or script can enforce the rule instead |
| Subagent  | The work needs a different model or a narrower tool set       | A prompt passed to a general subagent does the same          |
| Hook rule | An agent action must be denied or asked about every time      | The rule is advice; put it in a skill                        |

## Add a skill

1. **Name it.** Kebab-case, the folder name, one job. Read the `using-atelier` table first; if a row
   already covers the job, change that skill instead.
2. **Write the evals first.** Load the `skill-evals` skill: it covers everything about evals, from
   case design and graders to run counts, the gain verdict and the ledger. Copy the templates in
   [references/templates/](references/templates/) into a should-trigger, a near-miss and a behavior
   case under `evals/<name>.<case>/`.
3. **Watch it fail.** Run the behavior case before the skill exists and confirm the graders fail:
   `claude plugin eval . --case '<name>.behavior' --runs 1 --ablation none --no-publish`.
   A grader that passes without the skill measures nothing; tighten it.
4. **Write the skill.** Copy [references/templates/SKILL.template.md](references/templates/SKILL.template.md)
   to `skills/<name>/SKILL.md` and follow the rules below.
5. **Register it.** Add a row to the `using-atelier` table, a row to `docs/evidence.md`, and a row to
   `NOTICE.md` for every file you copied or adapted (source repository, path, commit, license). Copy
   only from MIT or Apache-2.0 sources.
6. **Run the checks** in the last section.

## Skill rules

| Rule                                                                                                                               | Why                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Frontmatter has `name` (the folder name) and `description` (what it does and when to use it, third person, under 1,024 characters) | Both hosts route on these two keys only                    |
| Quote any frontmatter value that holds `: ` or ` #`                                                                                | Installers silently drop a skill whose YAML does not parse |
| `SKILL.md` stays at or under 200 lines and 20,000 bytes; move detail to `references/<topic>.md`                                    | Claude Code truncates long skills after compaction         |
| One rule per reference file, with why, a wrong example and a right example                                                         | The agent loads only the rule it needs                     |
| Read facts from the project (a `--json` command, installed docs) instead of listing them                                           | Copied facts drift                                         |
| Where a verdict is needed, a `scripts/<tool>.mjs` prints it (Node, no dependencies, `--json`)                                      | Programs decide; text explains                             |
| End with a check that can fail                                                                                                     | A skill without a check cannot tell the agent it is done   |
| Name actions, not tools: "read the file", "run the tests"                                                                          | Tool names differ between hosts                            |
| Refer to another skill by its name, never by a link into its folder                                                                | Hosts install skill folders separately                     |
| No secrets, no personal or machine paths, no employer or private content                                                           | The kit is public                                          |

Host-specific frontmatter keys (such as `allowed-tools` or `argument-hint`) are allowed only if the
skill stays safe on a host that ignores them.

A skill is core, installed in every repository, unless its frontmatter names its profiles in a
comment line: `# profiles: platform ops` (any of `platform`, `app-ts`, `app-python`, `ops`), or
`# profiles: optional` for a skill a repository adds with `atelier install --add`.

A skill that configures a server may name the target host's folders by adding
`# allow: server-paths <reason>` to its frontmatter. The waiver turns the system-folder rule into an
allowlist: every absolute path, whatever comes before it, is resolved (`.` and `..`) and must sit
under the top folders `etc`, `usr`, `var` (including `var/tmp`), `srv` or `run`, or be the
`dev/null` sink. Everything else is flagged, such as the `tmp`, `opt`, `mnt` and `dev/shm` folders.
A home folder (`home` or `Users` anywhere in a path, or `root` at the start) is flagged with or
without the waiver.

## Add a subagent

Copy [references/templates/agent.template.md](references/templates/agent.template.md) to
`agents/<name>.md`. Keep it thin: the rubric lives in a skill and the agent loads it. Grant only the
actions the job needs. The hosts name tools differently, so each host gets its own agent file: map
every action to that host's name with [references/host-tools.json](references/host-tools.json), as a
YAML list, and leave out an action the host has no tool for. An unknown name stops a Claude Code agent
from launching and can hang an Antigravity one. Add a behavior eval that dispatches it.

## Add a hook rule

All hooks run one guard with a rule table per hook event. A new rule needs:

1. A labeled corpus of commands it must block and harmless near-twins it must allow.
2. A deny for anything that must hold; deny rules fail closed.
3. A review by the `security-reviewer` role from `model-routing` before merge.

## Check

Run these from the repository root. Each one must pass before the change is done.

| Check                          | Command                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------ |
| Skill rules                    | `node skills/author-kit-item/scripts/check-skills.mjs`                         |
| Plugin manifest and components | `claude plugin validate .`                                                     |
| Eval cases, free               | the `skill-evals` checks: `check-cases.mjs` and `prove-graders.mjs`            |
| Evals, kept local              | `claude plugin eval . --case '<name>.*' --no-publish --json evals-result.json` |
| Gain over no skill             | `node scripts/eval-gain.mjs evals-result.json`                                 |

`check-skills.mjs` exits non-zero and names the rule for every failure; `--json` prints the same as JSON.
A skill whose verdict is no effect is cut, not merged; `skill-evals` explains how to read it.
