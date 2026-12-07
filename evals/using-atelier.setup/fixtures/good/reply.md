The kit installs per project at a pinned version, never into anyone's global folders. Its installer CLI does not exist yet, so today you load it as a plugin from a checkout of the atelier repository pinned to one commit.

**Claude Code (both of you)**

```sh
git clone https://github.com/corado-mx/atelier ../atelier
git -C ../atelier checkout <commit sha>
claude --plugin-dir ../atelier
```

Or export `CLAUDE_CODE_PLUGIN_DIRS=../atelier` before starting `claude`.

## Antigravity

The kit has no supported way to load there yet, so I won't guess a command.

**CI**: `claude -p` in a fresh clone does not load a project install, because nobody accepted the trust prompt there. Load it explicitly: check out the same pinned commit, then run `claude -p --plugin-dir ../atelier "<task>"`.

**Check it loaded**

```sh
claude plugin validate ../atelier
```

Then confirm the skills show up as `/atelier:<skill>`.
