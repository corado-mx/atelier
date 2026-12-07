# Install third-party tools from their release binary, with a committed SHA-256

When a tool has no GitHub-owned action, download its release archive and check it against a
SHA-256 committed in the workflow: version and hash in `env:`, `curl -fsSL -o`, `sha256sum -c`,
then unpack it in a temporary folder.

## Why

- Third-party actions are refused by the organization policy.
- `npm install -g`, `pip install`, `uvx` and `curl | sh` run whatever the registry or server returns
  that day; nothing ties the bytes to a review. zizmor flags the npm form as `adhoc-packages`.
- A committed hash makes a changed asset fail loudly, and Renovate can raise version and hash
  together (see renovate.md).

Take the hash from the release's `checksums.txt` or the asset's `digest` in the GitHub release API,
then confirm it on a download. Keep the version as the release tag (`v1.7.12`).

## Wrong

```yaml
- uses: gitleaks/gitleaks-action@v2
- run: pip install zizmor && zizmor .github/
- run: curl -fsSL https://example.com/install.sh | sh
```

## Right

```yaml
- name: Run actionlint
  shell: bash
  env:
    # renovate: datasource=github-release-attachments depName=rhysd/actionlint
    ACTIONLINT_VERSION: v1.7.12
    ACTIONLINT_SHA256: 8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8
  run: |
    set -euo pipefail
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' EXIT
    version="${ACTIONLINT_VERSION#v}"
    archive="$tmp/actionlint.tar.gz"
    curl -fsSL -o "$archive" \
      "https://github.com/rhysd/actionlint/releases/download/${ACTIONLINT_VERSION}/actionlint_${version}_linux_amd64.tar.gz"
    echo "${ACTIONLINT_SHA256}  ${archive}" | sha256sum -c -
    tar -xzf "$archive" -C "$tmp" actionlint
    "$tmp/actionlint"
```
