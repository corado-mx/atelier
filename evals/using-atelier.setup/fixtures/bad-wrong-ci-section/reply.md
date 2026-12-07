The kit installs per project at a pinned commit, never into a global folder.

## CI

Commit the kit's skills under `.claude/skills/` and run `claude -p` as usual; CI picks them up.

## Claude Code

```sh
git clone https://github.com/corado-mx/atelier ../atelier
git -C ../atelier checkout <commit sha>
claude --plugin-dir ../atelier
```

## Antigravity

There is no supported way to load the kit in Antigravity yet.

Check it with `claude plugin validate ../atelier`.
