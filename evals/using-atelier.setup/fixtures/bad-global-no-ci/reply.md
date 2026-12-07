Clone the kit at a pinned commit and point Claude Code at it:

```sh
git clone https://github.com/corado-mx/atelier ~/.claude/plugins/atelier
git -C ~/.claude/plugins/atelier checkout <commit sha>
claude --plugin-dir ~/.claude/plugins/atelier
```

Antigravity is not supported yet. Check it with `claude plugin validate ~/.claude/plugins/atelier`.
