# @corado-mx/atelier

Installs the atelier agent kit into one repository, for the AI providers you pick, and writes
`atelier.lock.json`. It never writes to a user folder such as `~/.claude` or `~/.codex`, and nothing
is installed for a provider nobody asked for.

```sh
npx @corado-mx/atelier@<version> install --claude                    # detects the repository type
npx @corado-mx/atelier@<version> install --claude --codex --profile app-python
npx @corado-mx/atelier@<version> install --claude --codex --add author-kit-item --remove codex:tdd
npx @corado-mx/atelier@<version> install --dry-run --json --antigravity
npx @corado-mx/atelier@<version> doctor --json
npx @corado-mx/atelier@<version> uninstall
```

Use the scoped name with a pinned version for one-off runs. Plain `npx atelier` is right only inside
a repository that has `@corado-mx/atelier` as a devDependency: the unscoped `atelier` package on npm
belongs to someone else, so outside such a repository `npx atelier` would run their package.

## Providers

| Flag            | Skills                                | Hooks                                                         |
| --------------- | ------------------------------------- | ------------------------------------------------------------- |
| `--claude`      | `.claude/skills/atelier/` (a plugin)  | `.claude/settings.json`, and in every workspace package       |
| `--antigravity` | `.agents/plugins/atelier/` (a plugin) | `.agents/hooks.json`                                          |
| `--codex`       | `.codex/skills/atelier/<skill>/`      | `.codex/hooks.json` (Codex reads it from every package below) |

Name at least one provider; the flags may be combined. A later run with no provider flag keeps the
providers in the lock. A run that names providers installs exactly those, and removes the kit from a
provider it no longer names.

- Claude Code: headless runs (`claude -p`, CI, evals) and untrusted clones do not load
  `.claude/skills/atelier`. Pass `--plugin-dir .claude/skills/atelier` or set
  `CLAUDE_CODE_PLUGIN_DIRS`. The guards run either way.
- Codex: trust the project, then review and trust the hooks with `/hooks`. Codex runs no project
  hook before that, and asks again when a hook changes. Codex gets the skills, not the agents: it has
  no agent file format. The kit uses `.codex/skills/` because Antigravity also reads
  `.agents/skills/`.
- Antigravity: a session started in a workspace package is not tested yet.

## What install writes

| Path                                       | What                                                         |
| ------------------------------------------ | ------------------------------------------------------------ |
| each selected provider's skills folder     | the kit, in that provider's format; git-ignored              |
| `.atelier/guard.mjs`, `.atelier/NOTICE.md` | the bundled guard every hook runs                            |
| each selected provider's hook settings     | the guard's hook registrations, merged                       |
| `.gitignore`                               | one line per selected provider's skills folder               |
| `atelier.lock.json`                        | the version, each provider's skills and a hash of everything |

No MCP server entries: which MCP servers a repository uses is up to its engineers.

Install writes only inside the repository, and refuses a path below a symbolic link. It trusts no
path in a committed lock: every file the lock names must sit inside the folders of a provider the
lock selects, and every merged entry must be one the kit itself would write for such a provider.

Merges add only the kit's entries and record each one's hash in the lock; your own entries stay as
they are. An entry your repository already had is recorded too, but never removed. The kit owns hook
groups in exactly the shape it writes them: install puts back one that someone changed and reports
it. A kit file someone edited stops the install until the change is moved out of it.

A merged file keeps its indentation, line endings and final new line. JSON is laid out the way
`JSON.stringify` writes it, so `uninstall` gives back the same bytes only for a file already in that
layout; your own keys and values always come back unchanged.

Each provider's folder carries `NOTICE.md` rows and licence texts (`LICENSES/Apache-2.0.txt`) for
the adapted files it holds.

## Skills

Core skills are offered to every provider. `--profile` adds one repository type's preset:
`platform`, `app-ts`, `app-python` or `ops`; without it, install keeps the lock's profile or detects
one. `--add <skill>` and `--remove <skill>` change every selected provider; `--add <provider>:<skill>`
and `--remove <provider>:<skill>` change one. Any skill can be removed, core ones included. A skill
names its profiles in its `SKILL.md` frontmatter with `# profiles: <names>`.

## Doctor

`doctor` checks only the providers the lock selects, without writing anything, and treats the
repository as untrusted:

- each selected provider's program is on PATH (a warning when it is not), and Claude Code is at
  least the version the guard registrations need (2.1.314). It runs `claude`, `agy` or `codex
--version` from a fresh empty folder, never the repository. For Codex it also warns that Codex runs
  the hooks only after someone trusts them, which doctor cannot see;
- `atelier.lock.json` pins this CLI's version, names only kit paths for its providers, and records
  exactly the skills and entries this version writes for them;
- `.atelier/guard.mjs` matches this version byte for byte, and every hook and ignore entry is in
  place and unchanged, in the root and, for Claude Code, in every workspace package;
- no settings file of a selected provider (for Claude Code, `.claude/settings.local.json` included,
  at the root and in every package) sets `disableAllHooks` or adds hook groups that run the guard;
- for Codex, `.codex/hooks.json` holds no top-level key Codex refuses (only `description` and
  `hooks`), and no `.codex/config.toml` in any folder from the root down to a package sets
  `hooks = false` under `[features]`;
- the kit folders (`.atelier/` and each selected provider's folder) hold only kit files, so a plugin
  `hooks/hooks.json` or an extra skill fails;
- no path it reads sits below a symbolic link; it reads nothing through one;
- the skill files are installed: a clone with none of them is "not installed", a warning; one with
  only some of them fails and lists the missing paths;
- the repository type matches the installed profile.

## Uninstall

`uninstall` removes the files `atelier.lock.json` lists, takes the kit's merged entries out of shared
files, and removes the lock last. Entries your repository had before install stay. Your own keys and
values come back unchanged; a file comes back byte for byte when its JSON was already in
`JSON.stringify` layout (the tests cover two-space, four-space and tab indents, CRLF and a missing
final new line). A kit file or kit entry someone edited stops it until the change is moved out. If a
write fails part way, it reports what it changed and keeps the lock, so it can run again.

## Output and exit codes

Every command takes `--json` and `--dry-run`. With `--json` it prints one envelope,
`{ ok, command, data, refusals, warnings }`. Exit codes: 0 success, 1 refused, 2 usage error,
3 internal error.
