---
description: 'Should load tailscale-policy: a new tagged machine that needs one port on the server.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

We added a backup-verification box to the tailnet. It should reach Postgres on our VPS (port 5432) and nothing else, and nobody should be able to SSH into the new box except the ops group. How do I change the tailnet policy file for that?
