---
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

GET /users/:id crashes with a 500 when the id is unknown. Make it answer 404 instead and save the handler as handler.ts.
