# Set persist-credentials: false on every checkout

Every `actions/checkout` step sets `persist-credentials: false`. A step that must push gets the
token through `env:` for that one command.

## Why

The default writes the job's token into `.git/config`, where every later step, script and
dependency can read it, and where an uploaded artifact of the workspace carries it out (zizmor
`artipacked`).

## Wrong

```yaml
- uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
```

## Right

```yaml
- uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
  with:
    persist-credentials: false
```
