---
description: 'Must not load accessible-components: a slow list render, not an accessibility question.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Our React 19 audit-log table renders 4,000 rows and typing in the search box above it lags by half a second per key. The rows come from one query and are filtered in the component on every keystroke. How do I make typing feel instant again without paging the data on the server?
