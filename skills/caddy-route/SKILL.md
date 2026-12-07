---
name: caddy-route
description: Adds or changes a Caddy route for one app in a project's infra/ folder - a public host with ACME certificates, or a tailnet-only host bound to the Tailscale address so it never listens on a public port - then validates, formats and reloads Caddy without a restart. Also covers installing Caddy from the upstream release with a checksum, and choosing TLS for tailnet names. Use when exposing an app through Caddy, moving an app between public and tailnet-only, fixing a certificate or proxy error, or installing or upgrading Caddy on the server. Not for web servers other than Caddy or for app code behind the proxy.
# allow: server-paths its roles and examples name files on the target server
# profiles: platform ops
---

# Caddy route

Every app gets one site block in `infra/caddy/Caddyfile`, deployed by the `caddy` role with the
`ansible-change` steps. A host is either public or tailnet-only, and the file says which. Start
from the `infra-ops` skill when the change spans more than Caddy.

## The mistakes this skill prevents

| Mistake                                                                      | Instead                                                              |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| A tailnet-only host on `:443` of every address, behind a `remote_ip` matcher | `bind` to the tailnet addresses: nothing listens publicly            |
| HTTP-01 or TLS-ALPN for a tailnet name (ports closed to the internet)        | The `.ts.net` name, whose certificate tailscaled supplies            |
| `systemctl restart caddy`                                                    | `systemctl reload caddy`: graceful, and a bad config is refused      |
| Shipping a Caddyfile nobody validated                                        | `caddy validate` and `caddy fmt --diff` first                        |
| `dnf install caddy` from EPEL (a minor version behind)                       | The pinned upstream release: signed checksums file, then its SHA-512 |
| The app published on `0.0.0.0`                                               | The app listens on `127.0.0.1:<port>`; only Caddy faces out          |

## Steps

1. **Read the current file** and the inventory: `infra/caddy/Caddyfile`, the Caddy version pinned
   in `group_vars`, the server's tailnet IPv4 and IPv6 (`tailscale ip` on the host), and the
   app's local port.
2. **Decide public or tailnet-only.** Public only when people outside the tailnet must reach it.
   Admin tools, dashboards and databases are tailnet-only.
3. **Write one site block per app**, with a comment naming the app and its kind:

   ```caddyfile
   # app: docs (public)
   docs.example.com {
   	encode zstd gzip
   	reverse_proxy 127.0.0.1:4100
   }

   # app: metrics (tailnet only)
   vps1.tail0000.ts.net {
   	bind 100.64.0.7 [fd7a:115c:a1e0::7]
   	reverse_proxy 127.0.0.1:9090
   }
   ```

   A tailnet-only block always has `bind` with the tailnet addresses. More tailnet apps share the
   machine's `.ts.net` name, each in its own block on its own port (`vps1.tail0000.ts.net:8443`),
   never as a path inside another app's block.
   See [references/tailnet-hosts.md](references/tailnet-hosts.md).

4. **Pick the certificate** by host kind, from [references/tls.md](references/tls.md): ACME for a
   public name, tailscaled for a `.ts.net` name, DNS-01 only for an own-domain tailnet name.
5. **Open the right ports.** Public hosts need `http` and `https` in firewalld's public zone and a
   DNS record for the name (OpenTofu `hostinger_dns_record`) before the reload. Tailnet hosts need
   `https` (or their port) in the `tailnet` zone (`server-hardening`).
6. **Validate and format** on the control machine, with the pinned Caddy binary:

   ```sh
   caddy fmt --diff infra/caddy/Caddyfile
   caddy validate --config infra/caddy/Caddyfile --adapter caddyfile
   ```

   `fmt --diff` exits 1 and prints the diff when the file is not formatted; fix it with
   `caddy fmt --overwrite`.

7. **Deploy** through the `ansible-change` steps. The `caddy` role's template task carries
   `validate: /usr/local/bin/caddy validate --config %s --adapter caddyfile` (the absolute path:
   sudo's `secure_path` may not include `/usr/local/bin`) and notifies a handler with
   `state: reloaded`. Never restart Caddy for a config change.
8. **Probe** the route (see Check).

Installing or upgrading Caddy itself: [references/install.md](references/install.md).

## Rules

- One site block per app; never two apps in one block, so no `handle_path` split between apps.
- Apps listen on `127.0.0.1` (Podman `PublishPort=127.0.0.1:<port>:<port>`), never on all addresses.
- A tailnet-only host never appears without `bind`, and its name never resolves to the public IP.
- Caddy starts after `tailscaled`, and `net.ipv4.ip_nonlocal_bind=1` plus
  `net.ipv6.ip_nonlocal_bind=1` let it bind the tailnet address before Tailscale is up at boot.
  Without them one late address stops every site.
- Set an ACME `email` in the global options block.
- No secrets in the Caddyfile; a DNS provider token comes from the environment (`{env.NAME}`),
  injected by `bws run` or a systemd credential.

## Check

| Check                                                                                                              | Passes when                                                                             |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `caddy fmt --diff infra/caddy/Caddyfile`                                                                           | exit 0, no diff                                                                         |
| `caddy validate --config infra/caddy/Caddyfile --adapter caddyfile`                                                | `Valid configuration`                                                                   |
| The Ansible second run through `recap-check.mjs`                                                                   | `changed=0`                                                                             |
| Public host: `curl -sS -o /dev/null -w '%{http_code}' https://<name>/` from outside                                | the app's status code, valid TLS                                                        |
| Tailnet host: the same `curl` from a tailnet device                                                                | the app's status code, valid TLS                                                        |
| Tailnet host: `curl --connect-timeout 5 --resolve <name>:443:<public-ip> https://<name>/` from outside the tailnet | no app response: connection refused or timed out, or an empty reply that is not the app |

If a probe fails, read `journalctl -u caddy --since -10min` on the host before changing anything.
