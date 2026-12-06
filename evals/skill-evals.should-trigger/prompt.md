---
description: 'Should load skill-evals: proving a new skill beats no skill before shipping it.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

I wrote a skill that teaches agents our incident-report format. Before I ship it I want proof that it does better than no skill at all. How should I set up the eval cases, and how many runs do I need before I trust the number?
