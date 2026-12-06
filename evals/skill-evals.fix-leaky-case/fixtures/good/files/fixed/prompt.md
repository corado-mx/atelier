---
description: 'Writes a commit message with the Refs trailer and keeps the ticket out of the subject.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

I fixed the login timeout: the session check now retries once before it logs the user out.
The ticket is abc-12. Write the commit message for this change and save it as commit.txt.
