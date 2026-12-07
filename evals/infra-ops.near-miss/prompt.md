---
description: 'Must not load infra-ops: containers and Postgres on a laptop for local development, not the server.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Write a `compose.yaml` so I can run our Node app with Postgres 16 on my laptop for local development: a named volume for the database data, the app on port 3000, and the database password read from a local `.env` file that git ignores.
