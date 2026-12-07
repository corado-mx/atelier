---
description: 'Should load server-hardening: an SELinux denial on the server that someone wants to switch off.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Our AlmaLinux server started refusing to serve files from `/srv/static` after we moved them there, and `ausearch` shows AVC denials for httpd. A teammate suggests just putting SELinux in permissive mode for now. What should we do instead, and how do we put the fix in our Ansible roles?
