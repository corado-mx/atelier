---
name: using-atelier
description: Routes a task to the atelier skill that fits it, and explains how the atelier kit is installed, checked and updated in a project. Use when asked which atelier skill fits a task, what atelier provides, or how to install, check or update the kit. Not for general questions about tools, libraries or models.
---

# Using atelier

atelier is one agent kit for Claude Code and Google Antigravity. Every skill is also a slash command
(Claude Code namespaces them as `/atelier:<skill>`). This skill is the index: it picks a skill, then
gets out of the way.

## Pick a skill

Read the row's skill before you act on it. Never quote a skill you have not loaded in this session.

| Skill                   | Use it when                                                                                                                                                | Not for                                                                               |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `using-atelier`         | You need to know which atelier skill fits, or how the kit is installed                                                                                     | Doing the task itself                                                                 |
| `model-routing`         | Choosing which model writes, reviews or security-reviews a change, or dispatching work to a subagent or another host                                       | Comparing model prices or features in general                                         |
| `repo-conventions`      | Creating a repo or package, writing `AGENTS.md` or `CLAUDE.md`, naming a branch, titling or merging a PR, placing a design doc                             | Code style inside files, dependency versions                                          |
| `coding-guidelines`     | Writing or reviewing TypeScript, a CLI command, tests or page models, or fixing a lint finding on those rules                                              | Repo layout, branch or PR rules                                                       |
| `python-guidelines`     | Setting up, writing, reviewing or fixing Python code or a `pyproject.toml`, or a uv, ruff, mypy or pytest finding                                          | Notebooks, one-off scripts, questions about Python itself                             |
| `fast-ui`               | Building or fixing a screen, route loader, mutation, live update, shortcut or command palette in a TypeScript app, or a page that spins, polls or waits    | The server side of an event stream, visual design, UI tests                           |
| `ui-testing`            | Writing or fixing stories as tests, Playwright specs, screenshot baselines, accessibility checks, UI speed budgets or the UI lanes of CI                   | Unit tests of domain code, choosing test kinds outside the UI                         |
| `component-states`      | Writing or reviewing a component's stories file or its play functions: hover, keyboard focus, presses, disabled controls, one story per state              | Page tests, design tokens, setting up Storybook                                       |
| `accessible-components` | Writing or fixing a form, dialog, menu, select or other interactive component, or a report that something cannot be reached by keyboard or is read wrongly | Keyboard shortcuts and the palette, stories and tests, visual design                  |
| `react-composition`     | Adding a mode or variant to a React component, a component whose props keep growing, or designing a reusable component, provider or slot API               | Re-render performance, styling, accessibility, data fetching                          |
| `ui-review`             | Reviewing UI code, a frontend pull request, a component or a screen before merge, with the read-only `ui-reviewer` agent                                   | Writing or fixing the UI, non-UI code (`pr-review`), design critique from screenshots |
| `pr-review`             | Reviewing a PR, a branch or the changes since a commit, and printing or posting the verdict                                                                | Fixing findings, or replying to review comments                                       |
| `leaving-pr-comments`   | Posting or drafting a GitHub review, PR comment or reply to a reviewer or bot                                                                              | PR descriptions, commit messages, issue tickets                                       |
| `deslop`                | Any text for people before it is posted: PR bodies, comments, tickets, commit messages, docs                                                               | Code, or text the user wants posted word for word                                     |
| `testing-strategy`      | Planning which tests a change needs, where each goes and which CI lane runs it, or a test fails for an unknown reason                                      | Writing one test test-first, or property-test mechanics                               |
| `property-testing`      | Writing fast-check or Hypothesis properties, stateful tests, replaying a failure, or pairing laws with `law:<name>` tests                                  | Fuzzing binaries, mutation testing, example-based tests                               |
| `bend-verification`     | A costly rule needs a formal law: a Bend model, its broken twin, the proof and its CI check                                                                | Running Bend programs, other proof tools, ordinary properties                         |
| `tdd`                   | Building a feature or fixing a bug test-first, one red-green slice at a time                                                                               | Adding tests to finished code, or planning the test stack                             |
| `linear-workflow`       | Creating, updating, linking or moving Linear issues, posting progress updates or decisions for review, or publishing another skill's output to Linear      | Questions about Linear as a product, or other trackers                                |
| `to-spec`               | Turning a settled discussion into a spec and publishing it to Linear                                                                                       | Test spec files, API specs, design pages                                              |
| `to-tickets`            | Splitting a spec or plan into vertical-slice tickets with blockers, published to Linear                                                                    | Writing the spec itself, or a change that fits one ticket                             |
| `handoff`               | Stopping mid-task, or passing work to another agent, model or host in a fresh session                                                                      | Summaries for people, PR descriptions, commit messages                                |
| `release-train`         | A person asks to promote a build to nightly or stable, or to roll a channel back; only a person starts it                                                  | Opening or merging pull requests, fixing CI                                           |
| `dependencies`          | Adding or upgrading a package, Node, pnpm or TypeScript, reading a Renovate PR, or fixing an install, audit or lint warning                                | Explaining package.json fields in general                                             |
| `github-actions`        | Writing, fixing or reviewing workflows or composite actions under `.github/`, or CI refuses to start or reports the wrong result                           | Fixing code a CI job reports failing, release promotion                               |
| `design-doc`            | Writing or updating a design and its research as `docs/design/<feature>/DESIGN.html`                                                                       | ADRs, READMEs, PR descriptions                                                        |
| `author-kit-item`       | Adding or changing a skill, subagent or hook in atelier itself                                                                                             | Writing skills for other plugins, or editing project code                             |
| `skill-evals`           | Writing, fixing, running or reading eval cases for a skill or subagent, or recording its gain                                                              | Evaluating an app's model features, or benchmarking models                            |
| `infra-ops`             | Any change to the platform's server or its `infra/` folder: which tool owns it, in what order, under which shared safety rules                             | Application code, local dev containers, CI workflow files                             |
| `opentofu`              | Editing `.tf` files under `infra/`, reading a plan, a VPS replacement, a stuck lock or a provider upgrade                                                  | Ansible, host configuration, other clouds or Pulumi                                   |
| `ansible-change`        | Writing or running an Ansible playbook, role or inventory under `infra/`, with preview, approval and a no-change rerun                                     | Provisioning the server itself (OpenTofu)                                             |
| `server-hardening`      | Changing SSH, firewalld, automatic updates or SELinux on a server, or fixing an SELinux denial                                                             | First-time server setup, containers, desktops                                         |
| `vps-bootstrap`         | Setting up or rebuilding a server: from a fresh VPS to hardened and on the tailnet, or recovering from a lockout                                           | One change on a server that is already running                                        |
| `caddy-route`           | Adding or changing a Caddy route for an app, public or tailnet-only, its TLS, or installing Caddy                                                          | Other web servers, or the app behind the proxy                                        |
| `tailscale-policy`      | Adding, removing or reviewing tailnet access: grants, the `ssh` section, tags, CI lanes and policy tests                                                   | Debugging a connection, installing Tailscale                                          |
| `bws-secrets`           | A command, script, playbook or service needs a token, password or key, or a secret needs rotating                                                          | The Bitwarden password manager or browser logins                                      |
| `podman-quadlet`        | Writing, reviewing or validating Podman Quadlet units for a server service, or one does not generate, start or become healthy                              | Containerfiles, image builds, Kubernetes                                              |
| `restic-backup`         | Setting up or reviewing restic backups to B2, their schedule, retention, storage keys, or a failing backup, prune or check                                 | File sync with rclone or rsync, restore drills                                        |
| `restore-drill`         | A person asks for a restore drill or restore test of a backup; only a person starts it                                                                     | Setting up backups, a real recovery onto the live server                              |

Later waves add rows here. A row names one skill, when to use it, and the nearest task it is not for.

## How to route

1. Match the task against "Use it when". If two rows fit, pick the one whose "Not for" column does not
   exclude the task.
2. If a task needs several skills, list them in the order they run, for example `model-routing` to
   choose the reviewer, then `handoff` to write the reviewer's brief.
3. If no row fits, say "no atelier skill fits" and carry on without one. Do not stretch a skill to
   cover a task it was not written for.

## Install, check and update

The kit installs per project, never into a user's global folders, and always at a pinned version.

**Today.** The `@corado-mx/atelier` CLI and `atelier.lock.json` do not exist yet. Load the kit as a
plugin from a checkout of the atelier repository at a pinned commit: start Claude Code with
`--plugin-dir <atelier-checkout>`, or set `CLAUDE_CODE_PLUGIN_DIRS` to that folder. Check it loaded by
running `claude plugin validate <atelier-checkout>` and confirming the skills appear as
`/atelier:<skill>`. Antigravity has no supported way to load the kit yet; say so rather than guess.

**Planned.** Once the CLI ships, these replace the manual step:

| Action  | Command                                          | What it does                                                                         |
| ------- | ------------------------------------------------ | ------------------------------------------------------------------------------------ |
| Install | `npx @corado-mx/atelier@<version> install`       | Puts skills, agents and hooks in place for both hosts and writes `atelier.lock.json` |
| Check   | `npx @corado-mx/atelier@<version> doctor --json` | Reports missing files, host versions and drift from the lock                         |
| Update  | `npx @corado-mx/atelier@<version> sync`          | Brings installed files in line with the version in the lock                          |

With the CLI, the version comes from `atelier.lock.json`, and an unpinned `npx @corado-mx/atelier` is
never run. A lock with missing skill files means the kit is "not installed" in this clone.

Claude Code loads a kit installed in the project (`.claude/skills/atelier/`) only after someone
accepts the folder's trust prompt, and only in a session started at the repository root. Running with
`claude -p` is not enough. In CI, a fresh clone or any other folder nobody has trusted, load it
explicitly with `--plugin-dir` or `CLAUDE_CODE_PLUGIN_DIRS`.

## Check

End by naming the chosen skill (or "no atelier skill fits") and loading it. The name must be a row in
the table above; if it is not, the routing failed.
