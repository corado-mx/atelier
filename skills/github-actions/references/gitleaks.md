# Scope gitleaks to HEAD

Run gitleaks as `gitleaks git --log-opts="HEAD"` after a checkout with `fetch-depth: 0`, installed
from its release binary (see release-binaries.md).

## Why

`fetch-depth: 0` fetches every branch, and a bare `gitleaks git` scans every ref it finds. One
branch's test fixture then fails every open pull request. Each branch is scanned in its own pull
request; `--log-opts="HEAD"` limits the scan to history reachable from the commit under test.

## Wrong

```yaml
- uses: gitleaks/gitleaks-action@v2
```

```yaml
- run: "$tmp/gitleaks" git --redact
```

## Right

```yaml
- uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
  with:
    fetch-depth: 0
    persist-credentials: false
- name: Scan history with gitleaks
  env:
    # renovate: datasource=github-release-attachments depName=gitleaks/gitleaks
    GITLEAKS_VERSION: v8.30.1
    GITLEAKS_SHA256: 551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb
  run: |
    set -euo pipefail
    tmp="$(mktemp -d)"
    version="${GITLEAKS_VERSION#v}"
    curl -fsSL -o "$tmp/gitleaks.tgz" \
      "https://github.com/gitleaks/gitleaks/releases/download/${GITLEAKS_VERSION}/gitleaks_${version}_linux_x64.tar.gz"
    echo "${GITLEAKS_SHA256}  $tmp/gitleaks.tgz" | sha256sum -c -
    tar -xzf "$tmp/gitleaks.tgz" -C "$tmp" gitleaks
    "$tmp/gitleaks" git --redact --no-banner --log-opts="HEAD"
```
