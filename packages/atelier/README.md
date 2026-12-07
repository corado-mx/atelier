# @corado-mx/atelier

Installs the atelier agent kit into one repository for Claude Code and Google Antigravity, and
writes `atelier.lock.json`. It never writes to a user folder such as `~/.claude`.

```sh
npx @corado-mx/atelier@<version> install            # detects the repository type
npx @corado-mx/atelier@<version> install --profile app-python --add author-kit-item
npx @corado-mx/atelier@<version> install --dry-run --json
```

## What install writes

| Path                                                    | What                                                                   |
| ------------------------------------------------------- | ---------------------------------------------------------------------- |
| `.claude/skills/atelier/`                               | the kit as a Claude Code plugin; git-ignored                           |
| `.agents/plugins/atelier/`                              | the kit as an Antigravity plugin, in Antigravity's format; git-ignored |
| `.atelier/guard.mjs`, `.atelier/NOTICE.md`              | the bundled guard every hook runs                                      |
| `.claude/settings.json`, in every workspace package too | Claude Code hook registrations, merged                                 |
| `.agents/hooks.json`                                    | Antigravity hook registrations, merged                                 |
| `.mcp.json`, `.agents/mcp_config.json`                  | MCP servers, merged                                                    |
| `.gitignore`                                            | two lines that keep both plugin folders out of git                     |
| `atelier.lock.json`                                     | the version, the skill selection and a hash of everything              |

Install writes only inside the repository, and refuses a path below a symbolic link. It trusts no
path in a committed lock: every file the lock names must sit inside the kit folders above, and every
merged entry must be one the kit itself would write.

Merges add only the kit's entries and record each one's hash in the lock; your own entries stay as
they are. An entry your repository already had is recorded too, but never removed. The kit owns
keys that start with `atelier-` and hook groups that run `.atelier/guard.mjs`: install puts back
one that someone changed and reports it. A kit file someone edited stops the install until the
change is moved out of it.

A merged file keeps its indentation, line endings and final new line. JSON is laid out the way
`JSON.stringify` writes it, so `uninstall` gives back the same bytes only for a file already in that
layout; your own keys and values always come back unchanged.

Each plugin folder carries `NOTICE.md` rows and licence texts (`LICENSES/Apache-2.0.txt`) for the
adapted files it holds.

Headless runs (`claude -p`, CI, evals) and untrusted clones do not load `.claude/skills/atelier`.
Pass `--plugin-dir .claude/skills/atelier` or set `CLAUDE_CODE_PLUGIN_DIRS`. The guards run either way.

## Skills

The core is always installed. `--profile` adds one repository type: `platform`, `app-ts`,
`app-python` or `ops`; without it, install keeps the lock's profile or detects one. `--add` installs
an optional skill and `--remove` leaves out a profile skill; removing a core skill is refused. A skill
names its profiles in its `SKILL.md` frontmatter with `# profiles: <names>`.

## Output and exit codes

Every command takes `--json` and `--dry-run`. With `--json` it prints one envelope,
`{ ok, command, data, refusals, warnings }`. Exit codes: 0 success, 1 refused, 2 usage error,
3 internal error.
