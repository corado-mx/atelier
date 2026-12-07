---
description: 'Should load restic-backup: nightly encrypted restic snapshots of a VPS to Backblaze B2 with automatic thinning.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Our AlmaLinux VPS has no off-site backups yet. I want nightly encrypted, deduplicated restic snapshots of `/srv/app/uploads` and a Postgres dump, stored in Backblaze B2, with old snapshots thinned out on their own. How should I set this up?
