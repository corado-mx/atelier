---
name: model-routing
description: Decides which model writes, reviews and security-reviews each piece of work, using the project's atelier.roles.json, and how to dispatch work to subagents or another host. Use when planning, delegating or reviewing a change, choosing a reviewer, or when the model a role needs is not available.
# profiles: optional
---

# Model routing: who writes, who reviews

The rules live here, as roles. The kit names no models: which model fills each role is the project's
choice, in its own `atelier.roles.json`, so any provider works and models change without editing
this skill.

## Read the roles

Read `atelier.roles.json` at the repository root. Each role names one model and the host that runs it:

| Role                | Does                                                                     |
| ------------------- | ------------------------------------------------------------------------ |
| `writer`            | Writes the change, its design note and its interfaces                    |
| `reviewer`          | Reviews every change the writer made, adversarially                      |
| `security-reviewer` | Extra review for the changes listed under "Always get a security review" |

[references/atelier.roles.example.json](references/atelier.roles.example.json) shows the format with
placeholders; `host` is `claude-code`, `antigravity` or `codex`. If the project has no
`atelier.roles.json`, stop and ask the owner to add one. Do not guess models.

Resolve a role with this skill's script, run from the repository root, never by memory:

```sh
node <this-skill-folder>/scripts/roles.mjs reviewer --available <model-id>,<model-id> --json
```

It prints the role's model and host, and exits non-zero when the file is invalid, the role is missing,
the reviewer equals the writer, or the model is not in `--available`.

## Rules

1. **The model that writes a change never reviews it.** The reviewer role names a different model,
   preferably from a different vendor, since two models from one vendor share blind spots.
2. **Tests come from the model that did not write the code** under test.
3. **Always name the model when dispatching.** A dispatch without a model inherits the session's model,
   which is often the wrong one and the most expensive.
4. **If the required model is missing, report it and stop that step.** Never substitute another model,
   not even a "close" one. Say which role, which model it needs, and which models are available. A
   timeout or no reply from a reviewer counts as "not approved", never as approval.
5. **Every handoff is self-contained:** the goal, the files to read, what is ruled out, the limits, and a
   check that proves it is done. Use the `handoff` skill when the work crosses to another host or a
   fresh session.
6. **Never put credentials in a brief or a file.** Keys and tokens reach agents at the moment they are
   needed.

## Which role does what

| Work                                                                                          | Writes it                                           | Reviews it                                              |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------- |
| Architecture, design notes, interfaces between components, release and infrastructure scripts | `writer`                                            | `reviewer`, plus `security-reviewer` where listed below |
| Small, well-defined pieces: one adapter, one use case, one screen                             | `writer` or `reviewer`, whichever the owner assigns | the other one                                           |
| UI test code (page and component models, specs)                                               | whichever model did not write the feature           | the automated checks in CI                              |
| Research and fact-checking before a design is final                                           | one subagent per independent question               | `writer` combines the results                           |
| Broad searches across a codebase                                                              | a search subagent                                   | nobody (it only reports what it found)                  |

## Always get a security review

Dispatch the `security-reviewer` role for:

- A design decision before it is recorded as final, to check claims, limits and versions.
- Secrets, sign-in, firewall rules, network access rules, and infrastructure code that can delete things.
- Changes to hooks, the release process or branch protection.
- Anything that cannot be undone or becomes public: new repositories, DNS changes, opening a service to
  the internet.
- The end of each build step, as a final adversarial review.

## Subagents

- Use a subagent for reading-heavy exploration, independent research, or a review that should not see
  earlier conclusions. Give it the code, not your opinion of the code.
- Run several at once only when their questions are independent or they touch different files.
- Do not delegate a check you can do in a few steps yourself, and do not redo work you delegated.

## Check

Before any dispatch, run the script above for the role you need, with `--available` set to the models
you can dispatch to now.
Exit code 0 means dispatch to the printed model and name it. Any other exit code means report the
printed reason and do not dispatch.
