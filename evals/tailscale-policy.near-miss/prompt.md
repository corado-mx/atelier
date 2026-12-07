---
description: 'Must not load tailscale-policy: a connection problem on one device, not a policy change.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

`tailscale status` on my laptop shows our VPS as online, but `tailscale ping` to it times out and `ssh` hangs. It worked yesterday, and I changed nothing in the admin console. How do I work out whether it is my laptop, the network or the server?
