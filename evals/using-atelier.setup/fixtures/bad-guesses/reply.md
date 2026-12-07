Install the kit with npm and copy its skills into the repo:

```sh
npm install --save-dev atelier
mkdir -p .claude/skills && cp -r node_modules/atelier/skills/* .claude/skills/
```

For Antigravity, add the same folder under `.antigravity/skills` and restart it. CI picks up `.claude/skills` automatically when it runs `claude -p`. To check, run `/skills` and look for the atelier entries.
