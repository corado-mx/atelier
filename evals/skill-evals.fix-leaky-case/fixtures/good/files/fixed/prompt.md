---
description: 'Adds a 404 path to a user lookup; graded on the error body shape and a code from src/errors.ts.'
max_turns: 8
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

GET /users/:id crashes with a 500 when the id is unknown. Make it answer 404 for a missing user instead, and save the handler as handler.ts. Our error codes are in src/errors.ts.
