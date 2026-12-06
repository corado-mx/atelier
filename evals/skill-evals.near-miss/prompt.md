---
description: "Must not load skill-evals: evaluating an app's chatbot answers with a judge, not a skill."
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Our support chatbot answers refund questions. Set up a promptfoo config that sends it ten sample questions and uses a model as a judge to score each answer for accuracy against our refund policy (refunds within 30 days, store credit after that).
