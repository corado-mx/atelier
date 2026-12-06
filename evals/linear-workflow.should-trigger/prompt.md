---
description: 'Should load linear-workflow: file a Linear ticket for a bug found in the session.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Open a Linear ticket in the Platform team for the flaky checkout test we just found: "pays with a saved card" times out about once in ten CI runs since the payment iframe started loading lazily.
