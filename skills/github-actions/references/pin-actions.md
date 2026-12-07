# Use only GitHub-owned actions, pinned to a full SHA

`uses:` may name `actions/*`, `github/*`, a local action (`./...`) or an action of your own
organization, and every remote reference is a 40-character commit SHA followed by a `# vX.Y.Z`
comment. Reusable workflow calls follow the same rule.

## Why

- The organization policy allows only GitHub-owned actions and requires SHA pins. A run that breaks
  it fails at startup, before any step, with an error that names the action.
- The policy exempts reusable workflows from the pin rule, but a tag can still be moved to new code.
- The comment is how people and Renovate read the version. Renovate skips a bare SHA with no comment.
- Your own organization's actions are allowed, but callers pin them by SHA like any other.

Check that the SHA belongs to that release (the tag's commit on the action's repository) before
writing it. Never guess a SHA.

## Wrong

```yaml
- uses: actions/checkout@v7
- uses: pnpm/action-setup@v4
- uses: my-org/ci/.github/workflows/lint.yml@v1
```

## Right

```yaml
- uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
  with:
    persist-credentials: false
# pnpm comes from its release binary: see release-binaries.md
```

```yaml
jobs:
  lint:
    uses: my-org/ci/.github/workflows/lint.yml@0123456789abcdef0123456789abcdef01234567 # v1.4.0
```
