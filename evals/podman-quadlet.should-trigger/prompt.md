---
description: 'Should load podman-quadlet: moving a compose stack to rootless Podman services that systemd starts at boot.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Our API and its Postgres run from a `docker-compose.yml` on my laptop today. On the AlmaLinux 10.3 VPS I want both as rootless Podman containers that systemd starts at boot and restarts when they crash. Which files do I write, and where do they go on the server?
