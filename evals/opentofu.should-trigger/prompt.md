---
description: 'Should load opentofu: a plan that wants to replace the server after a data center change.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

I changed `data_center_id` on the `hostinger_vps` resource in our `infra/tofu` folder to move the server closer to our users, and now `tofu plan` says the VPS must be replaced. Is it safe to go ahead, and which exact commands should I run next?
