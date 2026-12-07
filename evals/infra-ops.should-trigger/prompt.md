---
description: 'Should load infra-ops: a change that spans DNS, a secret, a service, a route and tailnet access.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

We want to serve a new internal dashboard from our VPS at dash.corado.example, reachable only by people on our tailnet. It needs its own Postgres database and a login secret. Which pieces of the platform repo's `infra/` folder change for this, and in what order should we do them?
