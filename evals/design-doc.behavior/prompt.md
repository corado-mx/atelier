---
description: 'Places a design at docs/design/<feature>/DESIGN.html, named for the feature rather than the repository, with the Markdown drafts kept out of the commit.'
max_turns: 8
allowed_tools: [Read, Glob, Grep, Skill]
tags: [behavior]
---

We are in the repository acme-api, a corado-mx TypeScript service. I need the design doc for the new rate limits feature: per-API-key token buckets stored in Redis, plus the research that compared token bucket, fixed window and sliding log algorithms.

Don't write it yet. Tell me exactly which file gets committed for it and where the Markdown drafts go. End your reply with exactly two lines: `COMMIT: <repository-relative path of every committed file>` and `DRAFTS: <where the drafts live>`.
