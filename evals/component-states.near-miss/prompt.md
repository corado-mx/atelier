---
description: 'Must not load component-states: mapping exported design tokens into the Tailwind theme, not stories or states.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Our designers export color tokens as JSON like `{ "color": { "brand": { "500": { "$value": "#4f46e5", "$type": "color" } } } }`. We use Tailwind CSS v4. How do I turn this file into CSS variables that Tailwind classes like `bg-brand-500` can use, with a separate value for dark mode?
