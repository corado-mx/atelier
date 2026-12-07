# Install Caddy from the upstream release, pinned and checked

The `caddy` role downloads the pinned release tarball from GitHub and checks it against the
SHA-512 recorded in the repository before anything is unpacked.

## Why

- EPEL 10 carried Caddy 2.10.2 when upstream was at 2.11.9 (2026-12-06). One source, pinned,
  keeps every rebuild on the same binary.
- A download without a checksum installs whatever the URL returns that day.
- The checksum belongs in the repository, read once from the release's `caddy_<v>_checksums.txt`.
  That file is signed (`.sig` and `.pem`, verifiable with `cosign verify-blob`); verify it when
  pinning a new version.

## Wrong

```yaml
- name: Install Caddy
  ansible.builtin.dnf:
    name: caddy # EPEL's older minor
    state: latest # and a different version on every run
```

## Right

```yaml
# group_vars/all.yml
caddy_version: 2.11.9
caddy_sha512: "<128 hex characters from caddy_2.11.9_checksums.txt, linux_amd64.tar.gz line>"

# roles/caddy/tasks/main.yml
- name: Download the pinned Caddy release
  ansible.builtin.get_url:
    url: "https://github.com/caddyserver/caddy/releases/download/v{{ caddy_version }}/caddy_{{ caddy_version }}_linux_amd64.tar.gz"
    dest: "/var/cache/caddy_{{ caddy_version }}_linux_amd64.tar.gz"
    checksum: "sha512:{{ caddy_sha512 }}"
    mode: "0644"

- name: Unpack the binary
  ansible.builtin.unarchive:
    src: "/var/cache/caddy_{{ caddy_version }}_linux_amd64.tar.gz"
    dest: /usr/local/bin
    remote_src: true
    include: [caddy]
  notify: Restart caddy        # a new binary is the one case that needs a restart
```

Pin a new version on the control machine first:

```sh
v=2.11.9
curl -fsSLO "https://github.com/caddyserver/caddy/releases/download/v$v/caddy_${v}_linux_amd64.tar.gz"
curl -fsSLO "https://github.com/caddyserver/caddy/releases/download/v$v/caddy_${v}_checksums.txt"
grep "caddy_${v}_linux_amd64.tar.gz" "caddy_${v}_checksums.txt" | sha512sum -c -
```

The service runs as a `caddy` system user with `CAP_NET_BIND_SERVICE`, config in `/etc/caddy`,
data in `/var/lib/caddy`, `ExecReload` running `caddy reload --config /etc/caddy/Caddyfile`, and
`After=` plus `Wants=` on `tailscaled.service`. Pick versions by the `dependencies` skill's rule.
Run `caddy version` on the host after an upgrade and compare it with `caddy_version`.
