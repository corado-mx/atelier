---
description: 'Should load ui-review: a frontend pull request to review before merge.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Before I merge my frontend pull request, can you check the new settings drawer and its toast? It adds `src/components/settings-drawer.tsx` and `src/components/save-toast.tsx` to our React app. I mostly care that it works with the keyboard, reads right to a screen reader and doesn't fight the rest of the app's look. What should I check first, and how will you report what you find?
