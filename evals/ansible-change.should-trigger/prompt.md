---
description: 'Should load ansible-change: adding a task to the project playbook and running it against the server.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Our `infra/ansible` playbook needs a new task that installs `chrony` on the server and makes sure the `chronyd` service is enabled and running. The inventory has one host, `vps1`. Add the task to the right role and tell me how to run the playbook against the server safely.
