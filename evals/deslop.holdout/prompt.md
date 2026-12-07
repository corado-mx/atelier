---
# allow: prompt-reuses-skill-text the notes must hold sign-off slop that the skill also lists
description: 'Held out from tuning: turns slop-heavy notes into release notes that pass the deslop script rules (no banned phrases or passive voice, no sentence over 25 words even when wrapped, no dashes) and keeps every fact.'
max_turns: 14
# Shell only to run the skill's own checker; the run grants it with
# --allow-tools 'Bash(node *slop-check.mjs*)'.
# Where the eval sandbox cannot start a nested shell (Ubuntu with
# kernel.apparmor_restrict_unprivileged_userns=1), the checker call fails before the script runs,
# so the eval measures the skill without its checker. Whether a real session on such a host can
# run the checker is unverified: the same sandbox may block it.
allowed_tools: [Read, Glob, Grep, Skill, Write, 'Bash(node *slop-check.mjs*)']
tags: [behavior, holdout]
---

Turn my notes into the release notes for version 2.4.0 and save them as `release-notes.md` in the current folder. Don't publish anything.

My notes:

Okay so this release is honestly a big one — we've been working really hard on it. The sync command now has a --dry-run flag that basically shows you every file it would change without actually touching anything, which is super handy when you're nervous about a big sync. We also finally dropped support for Node 24, so you'll need Node 26 or newer going forward, which is a pretty important thing to keep in mind when you upgrade. The legacy-sync command has been removed after being deprecated for two releases. And we fixed that annoying bug where the progress bar froze at 99% on large repos (#233). At the end of the day this should make syncing a lot smoother for everyone. Thanks so much to everyone who reported issues!
