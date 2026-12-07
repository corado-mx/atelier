# Join a tailnet without the Tailscale action

`tailscale/github-action` is a third-party action, so the policy refuses it. Do what it does: install
the release binary by checksum, start the daemon with in-memory state, log in with a GitHub OIDC
token, and log out at the end.

## Why

- No stored auth key: the federated identity accepts the job's OIDC token, so nothing long-lived can
  leak.
- `ephemeral=true` removes the node when it logs out or goes away; `--state=mem:` leaves no key on
  disk.

Needs Tailscale 1.90.1 or later, `id-token: write` on the job, and a federated identity with the
`auth_keys` scope and a tag (here `tag:ci`). Set the identity's subject to this repository and the
job's environment (`repo:my-org/my-repo:environment:staging`): a pull request can grant itself
`id-token: write`, so the subject is what keeps it off the tailnet (see oidc.md).

These steps follow the action's source and were not run here, including the token request through
`ACTIONS_ID_TOKEN_REQUEST_*`; oidc.md gives the `actions/github-script` fallback. Run them once on a
draft pull request before relying on them.

## Wrong

```yaml
- uses: tailscale/github-action@v3
  with:
    authkey: ${{ secrets.TS_AUTHKEY }}
```

## Right

```yaml
smoke:
  environment: staging
  permissions:
    contents: read
    id-token: write # log in to the tailnet with OIDC
  steps:
    - name: Join the tailnet
      env:
        TS_VERSION: 1.90.1
        TS_SHA256: <sha256 of tailscale_1.90.1_amd64.tgz>
        TS_CLIENT_ID: ${{ vars.TS_CLIENT_ID }}
        TS_AUDIENCE: ${{ vars.TS_AUDIENCE }}
      run: |
        set -euo pipefail
        tmp="$(mktemp -d)"
        curl -fsSL -o "$tmp/ts.tgz" "https://pkgs.tailscale.com/stable/tailscale_${TS_VERSION}_amd64.tgz"
        echo "${TS_SHA256}  $tmp/ts.tgz" | sha256sum -c -
        tar -xzf "$tmp/ts.tgz" -C "$tmp" --strip-components=1
        echo "$tmp" >> "$GITHUB_PATH"
        sudo "$tmp/tailscaled" --state=mem: >"$tmp/tailscaled.log" 2>&1 &
        jwt="$(curl -fsSL -H "Authorization: bearer ${ACTIONS_ID_TOKEN_REQUEST_TOKEN}" \
          "${ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${TS_AUDIENCE}" | jq -r .value)"
        echo "::add-mask::${jwt}"
        sudo "$tmp/tailscale" up --client-id="${TS_CLIENT_ID}?preauthorized=true&ephemeral=true" \
          --id-token="${jwt}" --advertise-tags=tag:ci --hostname="ci-${GITHUB_RUN_ID}"
    # ... steps that use the tailnet ...
    - name: Leave the tailnet
      if: always()
      run: sudo "$(command -v tailscale)" logout
```
