---
description: 'Should load testing-strategy: planning which tests a new package needs and which lane runs them.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

We're starting a new `billing` package with a Postgres repository and a Stripe client behind ports. Which kinds of tests should it have, where do they go, and which of them should run on every pull request versus nightly?
