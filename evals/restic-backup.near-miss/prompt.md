---
description: 'Must not load restic-backup: a one-way rclone copy to B2 is file sync, not snapshots.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

I want a one-way copy of my `~/Photos` folder to a Backblaze B2 bucket with rclone, every night, and photos I delete locally must stay in the bucket. What command and flags should I use?
