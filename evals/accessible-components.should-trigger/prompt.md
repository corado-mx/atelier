---
description: 'Should load accessible-components: a keyboard and screen reader complaint about a custom dropdown.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

A user who navigates our React app with only a keyboard and a screen reader says the "Sort by" dropdown on the reports page cannot be opened, and that VoiceOver reads it as "group". It is a styled `div` with an `onClick` that shows a list of `div`s. We use shadcn/ui. What should we change so it works for them, and how do we keep this kind of bug out of new components?
