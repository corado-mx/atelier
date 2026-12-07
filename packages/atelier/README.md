# @corado-mx/atelier

Installs the atelier agent kit into one repository for Claude Code and Google Antigravity, and
writes `atelier.lock.json`. Hook registrations and MCP entries land in the next change. It never writes to a user folder such as `~/.claude`.

```sh
npx @corado-mx/atelier@<version> install            # detects the repository type
npx @corado-mx/atelier@<version> install --profile app-python --add author-kit-item
npx @corado-mx/atelier@<version> install --dry-run --json
```

## What install writes

| Path                                       | What                                                      |
| ------------------------------------------ | --------------------------------------------------------- |
| `.claude/skills/atelier/`                  | the kit as a Claude Code plugin                           |
| `.agents/plugins/atelier/`                 | the kit as an Antigravity plugin, in Antigravity's format |
| `.atelier/guard.mjs`, `.atelier/NOTICE.md` | the bundled guard every hook runs                         |
| `atelier.lock.json`                        | the version, the skill selection and a hash of everything |

Install writes only inside the repository, and refuses a path below a symbolic link. It trusts no
path in a committed lock: every file the lock names must sit inside one of the folders above.

A kit file someone edited stops the install until the change is moved out of it.

Each plugin folder carries `NOTICE.md` rows and licence texts (`LICENSES/Apache-2.0.txt`) for the
adapted files it holds.

Headless runs (`claude -p`, CI, evals) and untrusted clones do not load `.claude/skills/atelier`.
Pass `--plugin-dir .claude/skills/atelier` or set `CLAUDE_CODE_PLUGIN_DIRS`.

## Skills

The core is always installed. `--profile` adds one repository type: `platform`, `app-ts`,
`app-python` or `ops`; without it, install keeps the lock's profile or detects one. `--add` installs
an optional skill and `--remove` leaves out a profile skill; removing a core skill is refused. A skill
names its profiles in its `SKILL.md` frontmatter with `# profiles: <names>`.

## Output and exit codes

Every command takes `--json` and `--dry-run`. With `--json` it prints one envelope,
`{ ok, command, data, refusals, warnings }`. Exit codes: 0 success, 1 refused, 2 usage error,
3 internal error.
