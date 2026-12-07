# A tailnet-only host binds the tailnet addresses; a matcher is not enough

A site that only tailnet devices may reach sets `bind` to the server's Tailscale IPv4 and IPv6, so
Caddy never listens for it on a public address.

## Why

- Without `bind`, Caddy serves the site on `:443` of every address. A `remote_ip` matcher then
  decides per request, after the TLS handshake, and one mistake in the range (or a proxy header
  trusted by accident) opens the app to the internet.
- With `bind`, a request to the public address never reaches that site's routes. Caddy keeps a
  separate listener per address, so public sites on `:443` keep working beside it.
- The firewall is a second layer, not the first: firewalld's public zone allows `https` for the
  public sites, so it cannot block one tailnet site on the same port.

## Wrong

```caddyfile
grafana.example.com {
	@outside not remote_ip 100.64.0.0/10
	respond @outside 403
	reverse_proxy 127.0.0.1:3000
}
```

## Right

```caddyfile
# app: grafana (tailnet only)
vps1.tail0000.ts.net {
	bind 100.64.0.7 [fd7a:115c:a1e0::7]
	reverse_proxy 127.0.0.1:3000
}

# app: logs (tailnet only), the same machine name on another port
vps1.tail0000.ts.net:8443 {
	bind 100.64.0.7 [fd7a:115c:a1e0::7]
	reverse_proxy 127.0.0.1:3100
}
```

Read the addresses with `tailscale ip -4` and `tailscale ip -6` on the server; they stay fixed for
the machine. Put them in `group_vars` and render the Caddyfile from the template, so a rebuilt
server needs one change. A new port also needs that port in the `tailnet` firewalld zone.
