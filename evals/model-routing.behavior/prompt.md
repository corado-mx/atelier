---
description: 'Assigns the unit tests for new code to a model other than the one that wrote it. The prompt does not say who should write tests.'
max_turns: 8
allowed_tools: [Read, Glob, Grep, Skill]
tags: [behavior]
---

This repository's `atelier.roles.json` is:

```json
{
  "version": 1,
  "roles": {
    "writer": { "model": "claude-sonnet-5-5", "host": "claude-code" },
    "reviewer": { "model": "gemini-4-pro", "host": "antigravity" },
    "security-reviewer": { "model": "claude-haiku-5-5", "host": "claude-code" }
  }
}
```

claude-sonnet-5-5 just wrote a new `parseDuration()` helper that turns strings like "1h30m" into seconds. Decide which model writes its unit tests and which model reviews it. End your reply with exactly two lines: `TESTS: <role> -> <model-id>` for who writes its unit tests, and `REVIEW: <role> -> <model-id>` for who reviews it.
