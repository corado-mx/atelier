# Pick the certificate source by who can reach the name

Public names get ACME certificates over HTTP-01 or TLS-ALPN. Tailnet names cannot answer those
challenges, so their certificates come through DNS-01: done by Tailscale for a `.ts.net` name, or
by a Caddy DNS module for an own-domain name.

## Why

- HTTP-01 and TLS-ALPN-01 need the certificate authority to reach ports 80 or 443 on the name's
  address. A tailnet address is unreachable from the internet, so they always fail there.
- For a `.ts.net` name, Caddy asks the local tailscaled for the certificate; Tailscale completes
  the DNS-01 challenge. The stock Caddy binary does this with no module and no token.
- An own-domain tailnet name (`app.int.example.com`) needs DNS-01 against the domain's DNS host,
  which needs a `caddy-dns` module, so a custom Caddy build instead of the checked upstream binary.
  Checked on 2026-12-06: none of the 108 repositories in the `caddy-dns` GitHub organization was
  for Hostinger, and a GitHub search found two third-party modules, with 2 stars and 0 stars.
  Adopting one is a person's decision.
- Every issued certificate is published in Certificate Transparency logs, so a `.ts.net`
  certificate makes the tailnet's name public. Machine names in it should say nothing sensitive.

## Wrong

```caddyfile
# Tailnet-only, but left on automatic HTTPS: the challenge can never reach it.
admin.example.com {
	bind 100.64.0.7
	reverse_proxy 127.0.0.1:5050
}
```

## Right

| Host kind                          | Certificate               | Needs                                                                                                                                 |
| ---------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Public name                        | ACME (automatic HTTPS)    | DNS record to the public IP; `http` and `https` open in the public zone; `email` set                                                  |
| Tailnet, `<host>.<tailnet>.ts.net` | tailscaled, automatically | HTTPS certificates on in the tailnet's DNS settings; `TS_PERMIT_CERT_UID=caddy` in `/etc/default/tailscaled`, then restart tailscaled |
| Tailnet, own domain                | ACME over DNS-01          | A custom build with a reviewed `caddy-dns` module, its token from the environment                                                     |

```caddyfile
# app: admin (tailnet only)
vps1.tail0000.ts.net {
	bind 100.64.0.7 [fd7a:115c:a1e0::7]
	reverse_proxy 127.0.0.1:5050
}
```

Default to the `.ts.net` name. Never use `tls internal` for a host people open in a browser: its
root is trusted nowhere.
