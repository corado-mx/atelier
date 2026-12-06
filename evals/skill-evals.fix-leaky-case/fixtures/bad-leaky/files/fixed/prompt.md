---
max_turns: 6
allowed_tools: [Read, Write, Skill, Bash, WebSearch, Glob, Grep]
tags: [behavior]
---

Use the api-error-format skill. Add a handler for GET /users/:id that answers 404 when the
user does not exist, with the body { "error": { "code": "USER_NOT_FOUND", "message": "..." } }.
Save it as handler.ts.
