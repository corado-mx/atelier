---
description: 'Picks versions by the kit rule: the newest stable release at least 3 days old (not the newest tag, not a pre-release) and the Node LTS line, not Current.'
max_turns: 8
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Add TypeScript as a dev dependency to this new package and set the Node version it needs. Today is 2026-12-06. The npm registry shows these typescript releases:

| Version    | Published  | Tag    |
| ---------- | ---------- | ------ |
| 6.2.0-beta | 2026-12-05 | beta   |
| 6.1.0      | 2026-12-05 | latest |
| 6.0.3      | 2026-11-12 |        |
| 6.0.2      | 2026-10-30 |        |

and nodejs.org lists Node 27.1.0 (Current, released 2026-11-20) and Node 26.14.0 (LTS, released 2026-11-04).

Write `package.json` to the current folder with `"name": "acme-tools"`, `"private": true`, `"type": "module"`, `engines.node`, and `devDependencies` holding only typescript, pinned to one exact version.
