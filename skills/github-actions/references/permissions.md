# Set permissions: {} at the top and grant per job

The workflow starts with `permissions: {}`. Each job lists only the scopes its steps use, and every
grant other than `contents: read` carries a comment saying why.

## Why

- Without a block, every job gets the repository's default token, which may write to code, issues
  and packages.
- A top-level grant reaches every job, including ones added later.
- zizmor reports `excessive-permissions` and `undocumented-permissions`; the checker reports a
  missing or non-empty top-level block and any `write-all` or `read-all`.

## Wrong

```yaml
permissions:
  contents: write
  pull-requests: write
jobs:
  test: ...
```

## Right

```yaml
permissions: {}
jobs:
  test:
    permissions:
      contents: read
  label:
    permissions:
      pull-requests: write # add the size label
```
