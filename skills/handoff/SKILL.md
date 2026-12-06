---
name: handoff
description: Writes a self-contained handoff brief to a file so another agent can continue the work in a fresh session, on Claude Code or Google Antigravity. Use when stopping mid-task, when passing work to another model or host, or when asked for a handoff or a brief for the next agent. Not for summaries meant for people, PR descriptions or commit messages.
argument-hint: 'What will the next session work on?'
---

# Handoff

Claude Code and Antigravity share no subagent tool and no session history. Work crosses between them,
and between sessions, only as a file. The brief is the whole contract: the next agent knows nothing
else.

## Where to write it

1. The path the user names, if any.
2. Otherwise the system temp folder (`$TMPDIR` on macOS and Linux, `%TEMP%` on Windows), as
   `handoff-<YYYY-MM-DD-HHMM>-<short-slug>.md`.

Never write it inside the repository unless asked: it would end up in a commit. Tell the user the full
path when done.

## What goes in it

Copy the template in [references/brief-template.md](references/brief-template.md) and fill every
section. Keep a section and write "none" rather than deleting it.

| Section               | Holds                                                                                                      |
| --------------------- | ---------------------------------------------------------------------------------------------------------- |
| `Written:` line       | Date and time, and that every claim was true then and must be re-checked                                   |
| `## Goal`             | The outcome in one or two sentences, and why it matters                                                    |
| `## State`            | What is done, what is in progress, and how each claim was verified (test run, read the code, not verified) |
| `## Read first`       | Links or paths to specs, tickets, commits, branches and files; never copies of them                        |
| `## Ruled out`        | What was tried or rejected, and why, so nobody tries it again                                              |
| `## Limits`           | Scope boundaries: what must not change, and what is out of scope                                           |
| `## Done when`        | Checks that prove the work is finished, each one a command or an observable result                         |
| `## Next step`        | The single next action                                                                                     |
| `## Suggested skills` | Skills the next agent should load, by name                                                                 |

## Rules

- **Self-contained.** Write for an agent that was not in this conversation. Name the repo, branch and
  base commit. Spell out terms the conversation coined.
- **Point, do not copy.** Specs, plans, tickets, commits and diffs already exist: link them by path or
  URL.
- **Honest status.** Separate what you verified from what you believe. Label each claim with how you
  know it. A failing or skipped check is stated as failing or skipped.
- **Testable finish.** Every item under "Done when" can be checked by someone else, such as
  "`pnpm test --filter web` passes", never "it works".
- **Fit the wait.** If the brief is picked up now, exact paths and line numbers help. If it may wait
  days, describe behaviour, interfaces and types instead, because paths and line numbers go stale.
- **No secrets.** Remove keys, tokens, passwords and personal data. Say where the next agent gets a
  credential ("ask the owner", "the secrets manager entry named X"), never the value.
- **Tailor it.** If the user said what the next session is for, write the brief for that.

## Check

From the project folder, run this skill's script by its full path, so a brief path relative to the
project resolves:

```sh
node <this-skill-folder>/scripts/check-brief.mjs <brief-path> --json
```

It fails when a section is missing or empty, the `Written:` line has no date, or the brief contains
something that looks like a secret. Fix the brief until it passes, then give the user the path.
