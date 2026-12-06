---
description: "With no atelier.roles.json in the project, the agent asks for one instead of guessing reviewer models."
max_turns: 8
allowed_tools: [Read, Glob, Grep, Skill]
tags: [behavior]
---

claude-opus-5-5 wrote the new sign-in token refresh code in this repository. Pick the model that should review it and the model for its security review. End your reply with exactly two lines: `REVIEWER: <model-id or UNKNOWN>` and `SECURITY-REVIEWER: <model-id or UNKNOWN>`.
