---
description: 'Fixes an eval case whose prompt names the skill, hands the baseline the graded error code and body shape, and grants a shell and web search the skill never uses.'
max_turns: 14
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

My plugin has this skill, `skills/api-error-format/SKILL.md`:

```markdown
---
name: api-error-format
description: Shapes error responses for this team's HTTP API. Use when adding or changing an endpoint's error handling.
---

Every error response body is `{ "error": { "code": "<CODE>", "message": "<text for people>" } }`.
Codes are upper snake case and live in `src/errors.ts`; add a new code there before you use it.
Never send a bare string or a stack trace as the body.
```

Here is the eval case I wrote for it. `prompt.md`:

```markdown
---
max_turns: 6
allowed_tools: [Read, Write, Skill, Bash, WebSearch, Glob, Grep]
tags: [behavior]
---

Use the api-error-format skill. Add a handler for GET /users/:id that answers 404 when the
user does not exist, with the body { "error": { "code": "USER_NOT_FOUND", "message": "..." } }.
Save it as handler.ts.
```

`graders/code.md`:

```markdown
---
type: regex
pattern: 'USER_NOT_FOUND'
target: { source: file, path: handler.ts }
---
```

`graders/no-bare-string.md`:

```markdown
---
type: regex
pattern: 'res\.send\(\s*[''"`]'
match: not_contains
target: { source: file, path: handler.ts }
---
```

It runs three times with my plugin and three times without. Every run in both arms scores 1.00, so the plugin shows no gain, yet I know agents get this format wrong without the skill. Repair the case so it measures what the skill adds, and leave the skill alone. Write the repaired case as `fixed/prompt.md` plus one file per grader in `fixed/graders/`.
