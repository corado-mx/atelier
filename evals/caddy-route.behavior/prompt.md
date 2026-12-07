---
description: 'Adds a public and a tailnet-only site: the tailnet site uses the machine name and binds the tailnet addresses; the apply notes validate, format and reload, install the upstream release checked by SHA-512 rather than a distro package, and let Caddy fetch the tailnet certificate.'
max_turns: 20
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Our server `vps1` (AlmaLinux 10.3) runs Caddy in front of our apps. Its Tailscale addresses are 100.101.102.103 and fd7a:115c:a1e0::1234, its tailnet machine name is `vps1.tail1234.ts.net`, and its public IP is 203.0.113.10. Two new apps are running on it:

- `status` on 127.0.0.1:3001: our public status page, at status.example.com.
- `pgadmin` on 127.0.0.1:5050: only our team may use it, and everyone on the team is on the tailnet. Nobody outside the tailnet should be able to reach it at all.

This is the current `infra/caddy/Caddyfile`. Write the updated version to the same path:

```
{
	email ops@example.com
}

docs.example.com {
	reverse_proxy 127.0.0.1:4100
}
```

We are also building a second AlmaLinux 10.3 box for staging, and Caddy is not installed there yet. Write `infra/caddy/APPLY.md` with the exact commands to install Caddy on the staging box and to roll out this Caddyfile on `vps1`.
