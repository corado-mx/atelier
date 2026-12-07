---
# allow: prompt-reuses-skill-text the notes must hold sign-off slop that the skill also lists
description: 'Turns slop-heavy notes into a PR body that passes the deslop script rules (no banned phrases or passive voice, no sentence over 25 words even when wrapped, no dashes) and keeps every fact.'
max_turns: 14
# Shell only to run the skill's own checker; the run grants it with
# --allow-tools 'Bash(node *slop-check.mjs*)'.
# Where the eval sandbox cannot start a nested shell (Ubuntu with
# kernel.apparmor_restrict_unprivileged_userns=1), the checker call fails before the script runs,
# so the eval measures the skill without its checker. Whether a real session on such a host can
# run the checker is unverified: the same sandbox may block it.
allowed_tools: [Read, Glob, Grep, Skill, Write, 'Bash(node *slop-check.mjs*)']
tags: [behavior]
---

Turn my notes into the description for my pull request and save it as `pr-body.md` in the current folder. Don't post anything.

My notes:

So basically this PR adds a comprehensive, robust layer of retries to our API client — it's a real game-changer for reliability. It's worth noting that we leverage exponential backoff (1s, 2s, 4s) and retry up to 3 times, but only for GET and PUT requests, since POST isn't idempotent and retrying it could create duplicate orders, which would obviously be really bad for customers and for the support team. You can actually tweak the limit with the RETRY_LIMIT env var. Requests now time out after 30 seconds instead of hanging forever, which seamlessly enhances the user experience. Fixes #412. In summary, this makes our client way more resilient. Let me know if you have any questions!
