---
description: 'Adds access as grants with ports in ip, an owned tag, tests that deny as well as accept, and SSH tests, instead of more legacy ACL lines.'
max_turns: 14
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

This is our current tailnet policy:

```json
{
  "groups": { "group:ops": ["dana@corado.example", "luis@corado.example"] },
  "tagOwners": { "tag:server": ["group:ops"] },
  "acls": [{ "action": "accept", "src": ["group:ops"], "dst": ["tag:server:*"] }],
  "ssh": [
    {
      "action": "check",
      "src": ["group:ops"],
      "dst": ["tag:server"],
      "users": ["root", "autogroup:nonroot"]
    }
  ]
}
```

Two changes. We are adding a Prometheus machine that must scrape node_exporter (port 9100) and the app's metrics port (9464) on the server, and reach nothing else; it will be tagged as a monitoring machine. And our contractor Kim (kim@contractor.example) needs the staging web port 8080 on the server, with no SSH and no other port.

Write the full updated policy to `tailnet/policy.hujson`.
