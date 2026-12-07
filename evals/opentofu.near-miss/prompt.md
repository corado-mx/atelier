---
description: 'Must not load opentofu: infrastructure as code in Pulumi for another cloud.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Write a Pulumi program in TypeScript that creates a DigitalOcean droplet in fra1 with our SSH key and an A record for it in a DigitalOcean-managed domain. Keep the stack config for dev and prod separate.
