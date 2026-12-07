# atelier guard

One guard runs every atelier hook on Claude Code, Antigravity and Codex. The source is TypeScript in
`src/`. The build bundles it into one file with no dependencies, `.atelier/guard.mjs` at the
repository root, and writes the hook registrations to `registrations/`.

```sh
node .atelier/guard.mjs --host claude       # hook input on stdin, decision on stdout
node .atelier/guard.mjs --host antigravity
node .atelier/guard.mjs --host codex
```

## What it is for

The guard stops accidents by honest agents. It is not a security boundary: it reads command text,
and the shell runs meaning. These are the real controls:

- GitHub branch rulesets;
- GitHub secret scanning with push protection, and the CI secret scan;
- CODEOWNERS on agent configuration;
- credentials that cannot do dangerous things.

## Rules

| Rule id                       | Event and tools                     | What it does                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kit-rule-card`               | `SessionStart`                      | Adds the kit rule card. Adds the pinned `install` command when `atelier.lock.json` exists but this clone has no installed kit.                                                                                                                                                                                                                                                                    |
| `guard-self-protection`       | `PreToolUse`: shell, edit, write    | Denies writes to `.claude/settings*.json` (any folder), `.agents/hooks.json`, `.agents/plugins/`, `.claude/skills/atelier/`, `.codex/hooks.json` and `.codex/config.toml` (any folder), `.codex/skills/atelier/`, `.atelier/`, `atelier.lock.json`, `atelier.config.json` and `.mcp.json`, also by copying into or removing their folders, and by `apply_patch` or `applypatch` run in the shell. |
| `protect-default-branch`      | `PreToolUse`: shell                 | Denies pushes that reach the default branch, `main` or `master`, `--mirror`, `--all`, force pushes without `--force-with-lease`, `gh pr merge --admin`, and `gh api` ref writes.                                                                                                                                                                                                                  |
| `no-secrets-in-commits`       | `PreToolUse`: shell                 | Runs gitleaks before `git commit` (staged changes; with `-a` or a chained `git add`, also tracked changes and new files) and before `git push` (outgoing commits).                                                                                                                                                                                                                                |
| `no-printing-secrets`         | `PreToolUse`: shell, read, search   | Denies `env`, `printenv`, bare `export` and `set`, `echo` of a secret-named variable, `bws secret get` and `list`, `gh auth token`, and reading `.env` or key files.                                                                                                                                                                                                                              |
| `account-and-identity`        | `PreToolUse`: shell                 | Denies `gh auth` except `status`, `GH_TOKEN`, `GITHUB_TOKEN` or `GH_CONFIG_DIR` on a command, and `gh` writes when the active account is not the one in `atelier.config.json`.                                                                                                                                                                                                                    |
| `ticket-id-in-branch`         | `PreToolUse`: shell                 | Denies `git push` and `gh pr create` from a branch that does not start with a ticket id. `renovate/*` and `changeset-release/*` are exempt.                                                                                                                                                                                                                                                       |
| `no-bypassing-local-gates`    | `PreToolUse`: shell                 | Denies `--no-verify`, `git commit -n`, a replaced `core.hooksPath` or `core.worktree`, `HUSKY=0`, installs without a frozen lockfile, and `uv sync` without `--locked`.                                                                                                                                                                                                                           |
| `no-interactive-shells`       | `PreToolUse`: shell                 | Denies a shell, REPL or login started with nothing to run (`bash`, `bash -`, `python3`, `node -i`, `deno repl`, `ssh <host>`, `sudo -i`, `su`), because later input to it reaches no hook. Options after the script, and options that print and exit (`--version`, `node --test`), pass.                                                                                                          |     |
| `lint-and-format-after-edits` | `PostToolUse`: edit, write (Claude) | Reports Prettier and ESLint failures in the edited file.                                                                                                                                                                                                                                                                                                                                          |
| `workflow-check-after-edits`  | `PostToolUse`: edit, write (Claude) | Runs `check-workflows.mjs` after an edit under `.github` and reports what it finds.                                                                                                                                                                                                                                                                                                               |
| `local-gates-before-stopping` | `Stop`                              | Blocks the first stop while `typecheck`, `lint`, `format:check`, `test:unit` or the workflow checker fails in a touched package.                                                                                                                                                                                                                                                                  |

`atelier.config.json` names the GitHub account: `{ "github": { "account": "<login>" } }`.

- No file, or no `github` entry: the account check is off. When the file has no `github` entry, the
  session start card says so.
- A file that is not valid JSON, or a `github` entry with no valid account: the guard denies every
  `gh` write.
- The guard asks `gh api user` which account gh acts as, in the folder the `gh` command runs in,
  because `gh auth status` can name another account. A folder a variable decides denies the write.
- A `gh` command the guard does not know as a read counts as a write.

## Failure direction

- Deny rules fail closed. The guard denies a tool call when any of these happens:
  - a rule throws;
  - gitleaks is missing;
  - the programs one call runs (git, gitleaks, gh) take more than 25 seconds together, so the guard
    answers before the hosts' 30-second limit;
  - a push names a source that is not a plain ref;
  - a commit or push runs in a repository the command does not name plainly, such as `git -C "$DIR"`;
  - a rule needs git and git cannot run (a command that needs no git still runs);
  - the input is not JSON, or names no tool or command.
- Claude Code: every `PreToolUse` registration sets `"onFailure": "block"`, so a guard that cannot
  start or times out blocks the call. The guard denies with JSON, or with exit code 2 when it fails.
  The registrations need Claude Code 2.1.314 or later: `onFailure` arrived in 2.1.295, and a `Bash`
  matcher reaches `Monitor` commands from 2.1.314. `atelier doctor` checks the version.
- Codex: every `PreToolUse` registration sets `"onFailure": "block"` too, and Codex reads the same
  JSON decision and exit code 2 as Claude Code. Codex gives project hooks no project folder
  variable, so the command finds the guard at `$(git rev-parse --show-toplevel)`, after unsetting
  `GIT_DIR` and `GIT_WORK_TREE`; when git cannot answer, `node` fails and the call is blocked.
  Codex runs a project hook only after someone trusts it in `/hooks`, and asks again when the hook
  changes.
- Antigravity has no such setting and ignores a non-zero exit. The guard catches its own errors and
  prints `{"decision":"deny"}` with exit code 0. Only a hard crash or a timeout lets a call through.
- The stop gate blocks once when any gate fails, and lists the failures. Claude Code's
  `stop_hook_active` and Antigravity's `continuationActive` let the next stop through. A failure the
  base branch already has blocks once too; the agent can say so and stop again. A gate that cannot
  run never blocks. The whole gate takes at most 540 seconds; the guard reports a script the budget
  leaves out.
- On Antigravity, `PostToolUse` cannot report to the agent, so the generator leaves it out there;
  the stop gate runs the same checks. Codex gets no `PostToolUse` registration either, for now; the
  stop gate covers it.
- Codex has no read or search tool: it reads files through the shell, where the shell rules apply.
  Every Codex edit is one `apply_patch` call; the guard reads the files from the patch headers
  (`*** Add File:`, `*** Update File:`, `*** Delete File:`, `*** Move to:`), trimming each line as
  Codex does. Codex also runs `apply_patch <<'EOF'` sent as a shell command; the guard reads that
  patch the same way. A patch built at run time (`apply_patch "$PATCH"`, an unquoted here-document
  with `$`) names files no one can read beforehand, so it is denied.

## What it catches

The guard parses the whole command line, not its first word.

| What          | Forms                                                                                                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Chains        | `&&`, `\|\|`, `;`, `\|`, `&`, new lines, subshells, `{ }` groups                                                                                             |
| Substitutions | `$( )`, backticks, `<( )`, unquoted here-documents                                                                                                           |
| Wrappers      | `env`, `sudo`, `nohup`, `nice`, `time`, `command`, `exec`, `setsid`, `flock`, `timeout`, `xargs`, `find -exec`, `eval`, `bws run --`, `ssh <host> <command>` |
| Shells        | `sh -c`, `bash -c` and other shells, and a shell reading a here-document or a here-string                                                                    |

`bws run --` and `ssh` join their arguments with spaces before a shell reads them. The guard does
the same, so it reads `bws run -- bash -c "git push"` as `bash -c git push`.

## What it does not catch

- Commands built at run time, such as `$CMD` or `eval "$(curl ...)"`. The guard denies a push to
  a variable branch as unreadable; elsewhere a variable passes.
- Scripts and programs that run git themselves. Examples: `bash deploy.sh`, `make release`, a
  git alias.
- The folder a command runs in, for the branch rules. The secret scans and self-protection follow
  `cd` and `git -C`; the branch rules judge `cd ../other && git push` against the session's
  repository. A `cd` inside `( )` also moves the commands after the group.
- PowerShell syntax beyond what the POSIX reader understands. Simple PowerShell commands such as
  `git push origin main` are read the same way. PowerShell the reader cannot split passes, unless
  its text names `git` or `gh`; then the guard denies it as unreadable.
- Commands inside `$((...))`, `su -c`, `watch` or `coproc`. The guard reads commands in
  `${VAR:-...}` defaults, and denies a `case` statement inside `$( )` as unreadable.
- Input typed into a command that is already running. Codex's `write_stdin` and Antigravity's
  command input fire no hook, so the guard denies starting a shell or REPL with nothing to run.
  A program that asks for input on its own, such as `git rebase` opening an editor or a script
  that reads a prompt, still takes it unseen.
- `@file` mentions a person types in a prompt.
- Secrets in files the agent writes. gitleaks catches them at commit time; nothing catches them
  before.
- A project's own `.aws`, `.gnupg`, `.kube` or `.docker` folder. Those count as secrets folders only
  in the home folder; `.ssh` counts anywhere.
- A `.env` file deeper than the top of a folder that `grep -r` searches, and files the search
  tool lists on its own.
- A tag pushed by name (`git push origin v1.2.0`) is read as a branch, so the ticket-id rule
  denies it. Push tags with `refs/tags/<tag>` or `--tags`.

## Build and test

Run these from the repository root.

| Command                                          | What it runs                                                       |
| ------------------------------------------------ | ------------------------------------------------------------------ |
| `pnpm --filter @corado-mx/guard build`           | Bundles `.atelier/guard.mjs` and writes `registrations/`           |
| `pnpm --filter @corado-mx/guard build:check`     | Fails when a committed file differs from a fresh build             |
| `pnpm --filter @corado-mx/guard typecheck`       | `tsc --noEmit`                                                     |
| `pnpm --filter @corado-mx/guard lint`            | The coding-guidelines scanner on `src`                             |
| `pnpm --filter @corado-mx/guard test:unit`       | Parser tests, properties, and the corpus replayed with fakes       |
| `pnpm --filter @corado-mx/guard test:functional` | The corpus replayed through the bundle, every host, real git repos |

The labeled corpus is `test/src/fixtures/corpus.json`. Each pair is a call one rule denies and a
harmless near-twin the whole guard allows; each row lists every rule that denies it. Both test kinds
replay it through Claude Code's, Antigravity's and Codex's hook input formats.

## Registrations

`src/registrations.ts` builds each host's registrations from the rule table, so one place decides
which tools each event matches. The CLI reuses `claudeHooks`, `antigravityHooks` and `codexHooks`
for the committed `.claude/settings.json`, `.agents/hooks.json` and `.codex/hooks.json`. Nothing in this repository loads the
plugin shapes in `registrations/`: the eval job refuses a plugin root with hooks.

## Adding a rule

Add the rule to `src/rules/table.ts` with its `profile`. Profile rules (`platform`, `app-python`)
run only where `atelier.lock.json` names that profile, and the registrations include their tools
only for that profile. Every deny rule needs at least three pairs in the corpus, and every hook
change gets a review from the security reviewer role before merge.
