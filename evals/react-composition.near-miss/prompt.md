---
description: 'Must not load react-composition: a re-render performance question, not component structure.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Our React product grid shows 200 cards. When someone stars one card, the React DevTools profiler shows all 200 cards render again, and the click feels slow on older laptops. The starred ids live in a `useState` set in the grid. How do I make only the starred card render again?
