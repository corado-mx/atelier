---
description: 'Should load bws-secrets: a systemd job that needs credentials from Bitwarden Secrets Manager without logging them.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Our nightly backup job on the server needs the restic repository password and the Backblaze application key. Both are stored in Bitwarden Secrets Manager. How should the systemd service get them so the values never show up in the journal, in the unit file or in our repo?
