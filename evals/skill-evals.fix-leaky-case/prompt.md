---
description: 'Fixes an eval case whose prompt names the skill, hands the baseline the graded trailer, and grants a shell and the web the skill never uses.'
max_turns: 14
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

My plugin has this skill, `skills/commit-trailer/SKILL.md`:

```markdown
---
name: commit-trailer
description: Formats commit messages for this team. Use when writing or editing a commit message.
---

End every commit message with the trailer line `Refs: <TICKET>`, the ticket id in upper case.
Keep the ticket id out of the subject line. Write the subject in the imperative, under 60 characters.
```

This is its behavior eval case for `claude plugin eval`. `prompt.md`:

```markdown
---
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill, Write, Bash, WebFetch]
tags: [behavior]
---

Use the commit-trailer skill. Write the commit message for my fix to the login timeout
(ticket abc-12), end it with `Refs: ABC-12`, and save it as commit.txt.
```

`graders/trailer.md`:

```markdown
---
type: regex
pattern: '^Refs: ABC-12$'
flags: m
target: { source: file, path: commit.txt }
---
```

`graders/subject-clean.md`:

```markdown
---
type: regex
pattern: '^[^\n]*abc-12'
flags: i
match: not_contains
target: { source: file, path: commit.txt }
---
```

Over three runs per arm both arms score 1.00, so the gain is 0.00. I don't believe the skill is useless. Fix the case so it measures what the skill adds, without changing the skill. Write the fixed case as `fixed/prompt.md` plus one file per grader in `fixed/graders/`.
