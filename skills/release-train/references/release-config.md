# Read release facts from one config block on the default branch

## Rule

The repository's `AGENTS.md` holds one "Release" block with every fact a release needs. The skill
reads it from the default branch (`git show origin/main:AGENTS.md`), never from a pull request's
copy, and stops when a field is missing.

| Field             | Example                                                                        |
| ----------------- | ------------------------------------------------------------------------------ |
| Image             | `ghcr.io/corado-mx/example-app`                                                |
| Channels          | `nightly`, `stable`                                                            |
| Deploy command    | `ansible-playbook deploy.yml -e channel=<channel>`                             |
| Running digest    | `ssh app-host podman inspect --format '{{.ImageDigest}}' example-app`          |
| Health            | `systemctl is-active example-app`; `curl -fsS https://app.example.com/healthz` |
| Post-deploy check | `pnpm test:e2e --project smoke`                                                |
| Rollback          | the deploy command with the previous digest                                    |
| Records           | where release records go (a release issue, a channel, a file)                  |

## Why

A release that guesses an image name or a host can ship to the wrong place. Reading the block from
the default branch means a pull request cannot change the commands its own release will run.

## Wrong

```text
The image is probably ghcr.io/<org>/<repo>; promoting :latest to stable.
```

## Right

```markdown
## Release

- Image: `ghcr.io/corado-mx/example-app`
- Channels: `nightly`, `stable`
- Deploy: `ansible-playbook deploy.yml -e channel=<channel>`
- Running digest: `ssh app-host podman inspect --format '{{.ImageDigest}}' example-app`
- Health: `systemctl is-active example-app`, then `curl -fsS https://app.example.com/healthz`
- Post-deploy check: `pnpm test:e2e --project smoke`
- Rollback: the deploy command with the previous digest
- Records: the pinned "Releases" issue
```
