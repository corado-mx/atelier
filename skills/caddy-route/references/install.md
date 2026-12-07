# Install Caddy from the upstream release, pinned and checked

The `caddy` role downloads the pinned release tarball from GitHub and checks it against the
SHA-512 recorded in the repository before anything is unpacked. That SHA-512 is recorded only after
the release's checksums file passes a signature check tied to Caddy's own release workflow.

## Why

- EPEL 10 carried Caddy 2.10.2 when upstream was at 2.11.9 (2026-12-06). One source, pinned,
  keeps every rebuild on the same binary.
- A download without a checksum installs whatever the URL returns that day.
- The checksums file comes from the same release page as the tarball, so on its own it proves
  nothing against a tampered release. Caddy signs it keylessly with Sigstore: the `.pem`
  certificate names the workflow that signed it,
  `https://github.com/caddyserver/caddy/.github/workflows/release.yml@refs/tags/v<version>`, issued
  through GitHub's OIDC provider. `cosign verify-blob` with that exact identity fails for a file
  signed by anything else, and for any edited byte.
- cosign itself is pinned the same way: its release binary, checked against the SHA-256 committed
  in the repository.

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
  notify: Restart caddy # a new binary is the one case that needs a restart
```

Pin a new version on the control machine first. Install cosign once, checked against the SHA-256
committed in the repository (`cosign_sha256`, read from cosign's `cosign_checksums.txt` when cosign
was pinned):

```sh
set -euo pipefail
cv=v3.1.6
curl -fsSLO "https://github.com/sigstore/cosign/releases/download/$cv/cosign-linux-amd64"
echo "<cosign_sha256 from group_vars>  cosign-linux-amd64" | sha256sum -c -
chmod +x cosign-linux-amd64
```

Then verify the Caddy release and record its SHA-512:

```sh
set -euo pipefail
v=2.11.9
base="https://github.com/caddyserver/caddy/releases/download/v$v"
for f in "caddy_${v}_linux_amd64.tar.gz" "caddy_${v}_checksums.txt" \
  "caddy_${v}_checksums.txt.sig" "caddy_${v}_checksums.txt.pem"; do curl -fsSLO "$base/$f"; done
./cosign-linux-amd64 verify-blob \
  --certificate "caddy_${v}_checksums.txt.pem" --signature "caddy_${v}_checksums.txt.sig" \
  --certificate-identity "https://github.com/caddyserver/caddy/.github/workflows/release.yml@refs/tags/v$v" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  "caddy_${v}_checksums.txt"
grep "caddy_${v}_linux_amd64.tar.gz" "caddy_${v}_checksums.txt" | sha512sum -c -
```

`set -euo pipefail` stops the block at the first failed step, so a failed signature check never
reaches the checksum line. `Verified OK`, then `OK`, and only then copy the SHA-512 into
`caddy_sha512`. cosign 3 calls
`--certificate` and `--signature` deprecated in favour of a bundle, but Caddy publishes no bundle;
on 2026-12-06 both flags still verified Caddy 2.11.9 and rejected a changed checksums file. The
check needs the network: cosign confirms the signature against Sigstore's public log.

The service runs as a `caddy` system user with `CAP_NET_BIND_SERVICE`, config in `/etc/caddy`,
data in `/var/lib/caddy`, `ExecReload` running `/usr/local/bin/caddy reload --config /etc/caddy/Caddyfile`, and
`After=` plus `Wants=` on `tailscaled.service`. Pick versions by the `dependencies` skill's rule.
Run `caddy version` on the host after an upgrade and compare it with `caddy_version`.
