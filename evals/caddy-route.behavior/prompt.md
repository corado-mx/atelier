---
description: 'Adds a public and a tailnet-only site: the tailnet site uses the machine name and binds the tailnet addresses; the apply notes validate, format and reload, install the upstream release checked by SHA-512 rather than a distro package, and let Caddy fetch the tailnet certificate.'
max_turns: 20
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Our server `node7` (AlmaLinux 10.3) runs Caddy in front of our apps. Its Tailscale addresses are 100.88.12.34 and fd7a:115c:a1e0::8834, its tailnet machine name is `node7.tail5678.ts.net`, and its public IP is 192.0.2.40. Two new apps are running on it:

- `uptime` on 127.0.0.1:7301: our public uptime page, at uptime.example.org.
- `adminer` on 127.0.0.1:8088: only our team may use it, and everyone on the team is on the tailnet. Nobody outside the tailnet should be able to reach it at all.

This is the current `infra/caddy/Caddyfile`. Write the updated version to the same path:

```
{
	email ops@example.org
}

wiki.example.org {
	reverse_proxy 127.0.0.1:8181
}
```

We are also building a second AlmaLinux 10.3 box for staging, and Caddy is not installed there yet. Write `infra/caddy/APPLY.md` with the exact commands to install Caddy on the staging box and to roll out this Caddyfile on `node7`.
